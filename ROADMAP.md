# Roadmap

> 基线:**v0.6.1** · 目标平台:**DSH 0.2.2-rc.5**(npm `latest`)

本文件只写**已核对平台能力**的条目。所有结论来自 `dsh-tools` / `dsh-experimental-auto-review` 的源码,
不是推测;推测项会显式标注。

---

## 0. 现状 / Where we are

| 维度 | 状态 |
|---|---|
| 拦截点 | `tools/pre-execute` waterfall(`prepend`),对 `write` / `edit` / `apply_patch` 返回 `ask` |
| 审批面 | 平台 `ctx.approval.request()` → composer 接管;`reason` / `displayReason` 是文案 |
| 策略 | 工具过滤、后缀感知路径 glob(含 `..` 拒绝)、`apply_patch` 逐路径白名单、预览字符预算、可选的会话内记忆授权 |
| 预览 | `write` / `edit` 读当前文件后渲染行级 unified diff(≤96 KiB、≤1.5 s,失败即回退摘要);标题只放一行摘要,diff 走详情槽位 |
| 失败方向 | 没有 approval 服务、没有 agent,或审批策略为 `never` 时**让行**,不 fail-closed;自身从不 `deny` |
| 浏览器半区 | 审计 tab(`sidebar.right.pane.tab`)+ 审批卡片 diff 详情(`conversation.approval.detail`),只读,经自建 `writeGate` Remote |
| 质量 | 106 个用例 + host/client 双冒烟 |
| 发布 | 0.2.0 起 tag 驱动(OIDC trusted publishing + provenance) |

## 1. 已交付 / Delivered

### 0.3 — 真 diff 而不是预览 · 规模 M · ✅ v0.3.0

- `ctx.fs.resolve` + `stat` + `readText`,以会话工作目录为基准;`stat` 过 96 KiB 直接放弃;
- `host/diff.ts`:裁剪共同前后缀 → 中段 LCS(≤120k 单元格)→ 超界退化为整体替换块,渲染
  `@@ -a,b +c,d @@` + 上下文行,受 `previewChars` 预算约束;
- 读取受 `exec.signal` 与 1.5 s 超时约束,任何失败都回退到摘要预览;且只在「下游已放行」后才读;
- 验收已覆盖:对 3 行文件的 `edit`,审批文案里有 `@@ -1,3 +1,3 @@` 与上下文。

### 0.3 — `apply_patch` 的路径白名单 · 规模 S · ✅ v0.3.0

- 解析 `*** Update File:` / `*** Add File:` / `*** Delete File:` / `*** Move to:` 的全部路径;
- 全部命中 `allowPaths` 才整体放行,否则审批并在预览首行列出涉及文件;无法归因到路径的补丁仍然审批。

### 0.4 — 会话级「本次全部放行」 · 规模 S · ✅ v0.4.0

- 从已提交的 `approval/asked` / `approval/decided` 审计对学习授权(`session/event` 投递),不复制
  `serviceAsk` 的语义;
- 键为 `(session, tool, path)`,`apply_patch` 不记忆;内存态、不落盘、默认关闭(`rememberApprovals`);
- 验收已覆盖:同一文件第二次不再询问;拒绝后仍询问;换会话仍询问;关闭开关仍询问。

### 0.5 — 审计面板 · 规模 M · ✅ v0.5.0

- Host:`host/ledger.ts` 记录时间/工具/路径/结果(含「因记忆而放行」),`host/remote.ts` 用
  `TypertRemoteService` 暴露 `audit(sessionId)`;数据源仍是 `session/event` 的审计对;
- Client:`lib/client.js` 注册右侧栏 tab(`sidebar.right.pane.tab` + `.title`),经手写 contribution 挂载
  `writeGate` namespace;
- 验收已覆盖:client bundle 冒烟断言 tab 定义、三个槽位与两条 Remote 描述符都被注册。

### 0.6 — 结构化的 diff 详情 · 规模 S · ✅ v0.6.0

- `host/diff.ts` 现在先算结构化 hunk(双栏行号、`context`/`add`/`del`),再由同一份数据渲染纯文本;
  `host/patch.ts` 把补丁解析成文件 + hunk,弱编号(`@@` 无范围)时按游标顺延;
- ledger 存 `PreviewDetail`(`text` + `hunks` + `files` + `truncated`),`writeGate.detail` 原样返回;
- 客户端详情按 hunk 折叠、双栏行号、可滚动;结构缺失时退回纯文本;
- 验收已覆盖:diff/patch 的行号与 hunk 形状、codec 对结构化载荷的校验、bundle 冒烟。

## 2. 下一步 / Next

### 0.6.1 — 审阅面与审计可信度 · 规模 S–M · ✅ v0.6.1

> 决议:先兑现 0.6 已承诺的价值,不新增"更细粒度控制"类功能。依据:0.7 的技术前提不成立(见 §2.1);
> 且发布不足一天,GitHub 0 star / 0 issue、npm 下载数据未生成,没有任何用户证据支撑新功能立项。

- **标题/详情分离**:`displayReason` 收敛为一行摘要;整段 diff 只进 `conversation.approval.detail`;
- **`detailChars`**(默认 4000)与 `previewChars` 解耦:默认配置下结构化 hunk 不再在第 6 行被截断;
- **逐 hunk 文件归因**:`DiffHunk.path`,多文件补丁在详情里按文件分组;
- **审计可信化**:`AuditEntry.callId` / `files`、点条目下钻 diff、2 s 轮询刷新、200 条上限提示;
- **合成策略补齐**:下游已 ask 时也捕获详情/审计/授权,并把叠加文案写进下游的每个 locale;
- 待办(本版不含):真机走查、首次使用「为什么没弹窗」引导(README 已有三步排查)、会话授权可见/撤销、auto-review 真组合验证。

### 2.1 已判定不做:0.7「hunk 级裁剪后执行」

原计划(用户在卡片里勾选 hunk,Host 裁剪补丁后再执行)**不可实现**,不是工作量问题,是平台契约问题:

- `tools/pre-execute` 是判决 waterfall,不是入参改写点:`pipeline.ts` 在创建执行对象时
  `snapshotJsonValue(exec.arguments)` + `deepFreeze`,派发时 `tool.execute(exec.arguments, exec)`;
- `PreToolDecision` 只有 `allow | deny | cancel | ask`,注释原文 *Input rewriting is excluded because
  arguments are already logged and presented*(`dsh-tools/src/contracts.ts:366-379`);
- 审批结果闭集 `allowed-once / rejected / cancelled / unavailable`,卡片能力是 `onAllow / onReject`,
  没有承载「用户的部分选择」的字段;`conversation.approval.detail` 只是只读子槽位;
- `apply_patch` 在 base 组合里默认关闭(`applyPatch: false`),`write`(全量 content)与 `edit`(单次
  old→new)的入参里没有可裁剪的补丁。

唯一可能的形态是「部分审批 → 插件 deny 并让模型只重发选中 hunk」,代价是打破「插件从不 deny」的身份、
平台审计对语义矛盾、并需要保真补丁解析;需 spike 与产品签字,暂不承诺。

### 2.2 下一步候选(按证据排序)

1. **真机走查**(3 预设 × 弹窗/拒绝/记忆/详情/审计/与 auto-review 叠加)——`docs/design.md §7` 自认未做;
2. **首次使用可见性**:`danger-full-access`(approval `never`)下启用后完全静默,需在 README/设置页
   说明前置条件,或提供产品内诊断;
3. **会话授权可见/撤销**:`rememberApprovals` 已授予的 `(tool, path)` 目前无法查看或撤销;
4. **auto-review 组合验证**:两个插件都 `prepend`,真实顺序未在真机确认。

## 3. 明确不做 / Non-goals

- ❌ LLM 风险评审 —— 那是 `dsh-experimental-auto-review` 的职责,两者叠加只会让用户困惑。
- ❌ 自动拒绝 —— 拒绝权必须留在用户手里;插件只负责"把问题递到人面前"。
- ❌ 读取工作区之外的文件(预览读取同样以会话工作目录为基准)。
- ❌ 修改工具入参(平台在瀑布前已冻结入参,`PreToolDecision` 也不承载替代入参);
- ❌ 部分执行(平台没有「部分允许」通道,详见 §2.1)。

## 4. 持续工程 / Ongoing

| 类别 | 事项 |
|---|---|
| 平台漂移 | 每次 DSH rc 后核对 `tools/pre-execute` 的 `exec` 与判决形状;若上游开放「入参改写 / 审批携带载荷」,0.7 可重估 |
| 与其它策略共存 | 与 auto-review / 权限预设同时启用时,确认 `next()` 顺序仍然正确 |
| 性能 | 预览构造必须是纯函数且 O(内容长度),不能整文件读入后才截断 |
| 发布 | 版本号 + CHANGELOG 同一次提交;tag 与版本号一致 |
