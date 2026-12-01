# Roadmap

> 基线:**v0.2.0** · 目标平台:**DSH 0.2.2-rc.5**(npm `latest`)

本文件只写**已核对平台能力**的条目。所有结论来自 `dsh-tools` / `dsh-experimental-auto-review` 的源码,
不是推测;推测项会显式标注。

---

## 0. 现状 / Where we are

| 维度 | 状态 |
|---|---|
| 拦截点 | `tools/pre-execute` waterfall(`prepend`),对 `write` / `edit` / `apply_patch` 返回 `ask` |
| 审批面 | 平台 `ctx.approval.request()` → composer 接管;`reason` / `displayReason` 是文案 |
| 策略 | 工具过滤、后缀感知路径 glob、预览字符预算;全部 `Config` 字段、`.volatile()` |
| 失败方向 | 没有 approval 服务或没有 agent 时**让行**,不 fail-closed;自身从不 `deny` |
| 质量 | 25 个用例 + host 冒烟(5 条路径) |
| 发布 | 0.2.0 起 tag 驱动(OIDC trusted publishing + provenance) |

## 1. 下一步 / Next

### 0.3 — 真 diff 而不是预览 · 规模 M

现在 `displayReason` 里只有"将要写入的内容摘要",没有 old→new 的 diff。

- Host 侧用 `ctx.fs`(或 `workspaceFiles` 的读取方法)读旧内容,用 LCS 生成 unified diff
  (`dsh-workspace-explorer` 已有 4M 单元格预算的实现可以移植);
- 仍然塞进纯文本文案,但信息量从"新内容前几行"变成"改了什么";
- 风险:读文件是异步 I/O,必须受 `exec.signal` 与超时约束,且文件不存在(新建)时要优雅处理;
- 验收:对 `edit` 一个 200 行文件,审批文案里能看到 `@@` 与 3 行上下文。

### 0.3 — `apply_patch` 的路径白名单 · 规模 S

- 从补丁文本解析 `*** Update File:` / `*** Add File:` / `*** Delete File:` 的路径,逐个过 allowlist;
- 全部命中白名单才放行,否则整体审批;
- 验收:补丁只改 `docs/**` 时不弹窗;混入 `src/**` 时弹窗并列出越界的路径。

### 0.4 — 会话级「本次全部放行」 · 规模 S

- 记住 `(session, tool, path)` 的放行结果,在会话内不再重复询问;
- 依据:审批席位只返回一次性 `allowed-once`,持久化语义必须由本插件自己承担;
- 验收:同一文件连续三次写入,只在第一次询问;新会话重新询问。

### 0.4 — 审计面板 · 规模 M

- Host 记录每次 gate 的时间、工具、路径、判决;客户端加一个右侧栏 tab 展示(需要自建 Remote,
  模式与 `dsh-git-review` 相同);
- 收益:用户能看到"这一轮 agent 想改哪些文件、我放行了哪些";
- 验收:一次会话后,面板列出全部被 gate 的调用与结果。

### 0.5 — 上游请求:审批卡片支持自定义 slot · 规模 M

现在只能塞纯文本。若平台在审批接管里开放一个 slot,就能把 diff 渲染成真正的代码视图。
**这是推测项**:需要先确认 `ui-approval` 的扩展面,再决定是否提 issue。

## 2. 明确不做 / Non-goals

- ❌ LLM 风险评审 —— 那是 `dsh-experimental-auto-review` 的职责,两者叠加只会让用户困惑。
- ❌ 自动拒绝 —— 拒绝权必须留在用户手里;插件只负责"把问题递到人面前"。
- ❌ 读取工作区之外的文件。
- ❌ 修改工具入参(那是 waterfall 改写,超出"闸门"的语义)。

## 3. 持续工程 / Ongoing

| 类别 | 事项 |
|---|---|
| 平台漂移 | 每次 DSH rc 后核对 `tools/pre-execute` 的 `exec` 与判决形状;变更会直接让插件失声 |
| 与其它策略共存 | 与 auto-review / 权限预设同时启用时,确认 `next()` 顺序仍然正确 |
| 性能 | 预览构造必须是纯函数且 O(内容长度),不能整文件读入后才截断 |
| 发布 | 版本号 + CHANGELOG 同一次提交;tag 与版本号一致 |
