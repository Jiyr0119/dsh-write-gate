# 设计:写入前审批闸门 / Design: a pre-write approval gate

> 目标版本:DSH 0.2.2-rc.5(本机 Desktop 安装)。以下事实都从安装包源码核对过,不是凭印象。

## 1. 平台给了什么(核对结论)

**拦截点**:`tools/pre-execute` 是一个 waterfall。平台自己在 `dsh-tools` 的 pipeline 里这样调用:

```js
const gate = await this.ctx.waterfall(carrier, "tools/pre-execute", exec, () => ({ kind: "allow" }))
```

插件侧的写法(与 `dsh-experimental-auto-review` 一致):

```js
ctx.on("tools/pre-execute", async (exec, next) => {
  const downstream = await next()
  ...
  return { kind: "ask", reason, displayReason }
}, { prepend: true })
```

**`exec` 的形状**:`{ token, callId, rootCallId, name, signal, agent?, toolSet?, parent?, schema?, arguments }`。
`arguments` 是冻结的 JSON 快照 —— 就是模型调用工具时的入参,不需要自己再解析消息。

**判决的形状**:`{ kind: "allow" | "deny" | "cancel" | "ask", reason?, displayReason?, info? }`。

**`ask` 之后发生了什么**:pipeline 调 `serviceAsk(exec, ask)` → `ctx.get('approval').request({ agent, toolName, callId, reason, displayReason, signal })`,
返回值是 `allowed-once / rejected / cancelled / unavailable`。没有 approval 服务、或 `exec.agent` 不存在时,
**不会弹窗,而是直接 deny**(`APPROVAL_UNAVAILABLE`)—— 这决定了本插件的关键取舍。

**工具入参**(`dsh-tool-fs` 的 schema):

| 工具 | 参数 |
|---|---|
| `write` | `{ file_path, content }` |
| `edit` | `{ file_path, old_string, new_string, replace_all? }` |
| `apply_patch` | `{ patch }`(补丁文本,不含单一路径) |

## 2. 由此得出的三条设计决定

1. **默认关闭**(`enabled: false`)。装上就拦会让每轮对话都卡在审批上;要先在设置里显式打开。
2. **只 ask,不 deny**。闸门自己不承担拒绝责任:放行交给用户的审批,拒绝也由用户在审批里点。这样即使
   审批通道临时不可用,也不会把工具调用判死 —— 没有 approval / 没有 agent 时**直接让行**(`next()`)。
3. **先让下游判,再问用户**。`next()` 先跑;如果下游已经 deny/cancel,原样返回,不弹窗。这与 auto-review
   的写法一致,避免覆盖别人的策略。

## 3. 策略(纯函数,已单测)

```
enabled        总开关(默认 false)
tools          需要审批的工具名(默认 write/edit/apply_patch)
allowPaths     免审批路径 glob(默认空;`docs/**`、`*.md` 这类)
previewChars   审批文案里预览的字符预算(默认 400)
```

- **后缀匹配**:`docs/**` 同时匹配 `docs/a.md`、`./docs/a.md`、`/repo/docs/a.md`、`C:\repo\docs\a.md`,
  因为模型给的是相对还是绝对路径不确定。
- **预览**:`write` 显示行数/字节 + 前几行 `+`;`edit` 显示 `- 旧 / + 新`;`apply_patch` 显示补丁头。
  全部按 `previewChars` 截断,不会把整个文件塞进审批条。
- **`apply_patch` 没法按路径免审批**:入参是补丁文本,没有 `file_path`。要么整体审批,要么不 gate 它。

## 4. 为什么这个插件没有浏览器半区

审批界面由平台的 `ui-approval` 接管(composer takeover),`reason` / `displayReason` 就是它展示的文案。
第三方插件目前没有公开的"往审批卡片里塞自定义 diff 视图"的席位,所以本插件只做 Host 半区:
拦截 → 生成文案 → 交给平台审批。**没有自绘 UI 就没有渲染漂移**,也不需要 i18n 词典。

代价是预览只能是纯文本、宽度受限。这是下一步要解决的(见 §6)。

## 5. 边界与风险

| 风险 | 现状 | 缓解 |
|---|---|---|
| 审批文案被截断 | 平台审批条宽度有限 | `previewChars` 可调;超长内容只显示摘要而不塞全文 |
| 每次 write 都问,打断 agent 长任务 | 默认关闭;可按路径免审批 | 先小范围打开(如只 gate `apply_patch`) |
| 与 auto-review / 权限预设叠加 | 两者都是 pre-execute 监听器 | 先 `next()` 再 ask,尊重下游判决;必要时用 `prepend` 调顺序 |
| 无 approval 的 headless 组合 | 会 deny 而不是放行 | 本插件检测不到 approval 时直接让行 |
| `apply_patch` 多文件 | 只能整体审批 | 后续可在 Host 侧解析补丁路径再做 allowlist |

## 6. 路线图

1. **真实 diff 预览**:Host 侧读旧内容(平台 `ctx.fs` 或 `workspaceFiles`),用现有 LCS 生成 unified diff,
   再把 diff 放进 `displayReason`(仍是文本,但信息量高得多)。
2. **按路径解析 apply_patch**:从 `*** Update File:` / `*** Add File:` 提取路径,支持 allowlist。
3. **会话级"本次全部放行"**:记住 `(session, tool, path)` 的放行,减少重复询问。
4. **审计面板**:右侧栏 tab 列出被 gate 的调用与判决(需要 Host 记录 + 客户端 Remote,类似 git-review)。
5. **上游请求**:审批卡片支持自定义 slot,把 diff 渲染成真正的代码视图。

## 7. 验证现状

- `pnpm test`:25 个用例(策略、glob、预览、Config)
- `pnpm typecheck` / `pnpm build`(7.2 KB)/ `pnpm smoke`(加载产物、桩上下文跑通 pass/ask/allowlist/disabled/headless)
- **未做**:真机开启后的完整审批走查(需要安装并打开开关)、与 auto-review 同时启用时的顺序验证。
