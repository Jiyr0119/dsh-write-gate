# Roadmap

> 基线:**v0.10.4** · 目标平台:**DSH 0.3.0-rc.1**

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
| 浏览器半区 | 审计 tab(`sidebar.right.pane.tab`)+ 审批卡片 diff 详情(`conversation.approval.detail`)+ 行配置页(`plugins.row.config`);审计与详情只读,经自建 `writeGate` Remote,配置经平台 `configForms` |
| 质量 | 291 个用例 + host/client 双冒烟 |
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

### 0.9 — 一套视觉系统 · 规模 M · ✅ v0.9.0

- 三个界面统一到注入式样式表(`src/client/ui.ts`);卡片标题改成一句话动宾摘要,diff 与审计 tab 重做,
  行配置页对齐;截图按新界面重拍。详见 CHANGELOG。

### 0.10 — 审计证据导出 · 规模 S · ✅ v0.10.0

- 审计导出的 JSON 带出每条记录捕获的 diff(有结构化 hunk 给 hunk,否则给纯文本),并带
  `format` / `version` / `stats`;导出有进行中、成功与失败反馈,中英双语;
- 预览缓存与审计窗口对齐(全局 40 → 每会话 200,按会话隔离),审计行被挤出时同步释放它的 diff;
  导出文件名带会话前缀与时间戳;
- 新增展示元数据:icon、en/zh locale、DETAIL 文档与 640×300 预览图,插件管理器不再回退到 npm 包名、
  双语长描述与默认图形;
- 验收已覆盖:审计导出 15 例、窗口对齐 3 例、展示元数据契约 9 例、文案键一致性 4 例;构建与双冒烟通过。

### 0.10.2 — 授权语义与调用方边界 · 规模 S · ✅ v0.10.2

- 会话授权需在卡片显式勾选「记住」且 `rememberApprovals` 开启;仅 `allowed-once` 不再自动升级为
  会话授权;键绑定会话 + `realpath(cwd)` 摘要 + 工具 + 路径 + 目标 `dev:ino`(退化 `size:mtime`),
  命中前重新 `lstat`,cwd 变化清空;删除重建/符号链接重新询问;`apply_patch` 永不记忆。
- `writeGate` 全部 Remote 方法 owner-only,非 owner principal 返回 `write-gate/forbidden`;会话级
  绑定因平台 `RemoteInvocation` 无会话身份而仍为残余(见 README 信任边界)。
- 无障碍 AA:移除全部 `label-tertiary` 文本、状态色退出正文、错误/状态点与边线承载语义、
  Escape 收起行、空态/详情加载 live;测试 239 → 280,双冒烟覆盖显式记住与重建/cwd 变化。

### 0.10.3 — 文件身份指纹化 · 规模 XS · ✅ v0.10.3

- 文件身份从 `dev:ino` 收窄为 stat 指纹(`dev`、`ino`、`size`、`mtimeNs`、`ctimeNs`),每次命中前
  重新 `lstat`,任一字段变化即视为不同文件并重新询问;修复 ext4 上 `unlink` 复用 inode 导致删除重建
  仍命中旧授权的问题(CI 2 例失败);未存在的新文件绑定父目录 stat 指纹。
- 测试改为确定性构造(改变 size / 显式 `utimes`),新增 mock stat 用例验证同 `dev:ino` 下 `size` /
  `mtimeNs` / `ctimeNs` 变化仍重新询问;`280 → 288` 例,双冒烟与文档同步。

### 0.10.4 — 客户端样式热更新 · 规模 XS · ✅ v0.10.4

- `injectStyles()` 在旧 `<style id="dsh-write-gate-styles">` 仍存在时改为比较并原地替换 `textContent`
  为当前 `CSS`,不再因 id 存在直接返回;修复客户端 bundle 热更新后旧 CSS 滞留、需整页刷新才生效。
  重复调用幂等不堆叠标签,无 `document` 不抛错。
- `test/ui.test.ts` 新增 3 例(先红后绿)覆盖旧内容替换、标签唯一 / 重复调用不堆叠、无标签创建与
  无 `document` 不抛错;`288 → 291` 例,构建、类型检查与双冒烟通过,`lib/` 重建。

## 2. 路线图 / Roadmap

> 依据:2026-12-03 的发布后评审(产品 / UX / 架构三方,缺陷均有代码或平台源码证据)。
> 平台约束一律以 DSH **0.3.0-rc.1** 为准。

### 2.1 0.6.2 — 发布后止血 · 规模 S–M · ✅ v0.6.2

0.6.1 把 diff 从标题搬进详情槽位,但评审确认有 9 处"已发布却没兑现"的问题。0.6.2 只修不新增
(唯一的新增是评审要求的行配置页,它关闭的是 U1,不属于功能扩张)。

**交付状态**:F1–F9 全部修复,双冒烟通过;U1 以「注册 `plugins.row.config` 配置页」解决
(降级路径:无设置服务的组合仍用 profile patch)。U2 真机矩阵仍待执行。

| # | 问题 | 证据 | 验收 |
|---|---|---|---|
| F1 | 新建文件 / 无 `ctx.fs` / >96 KiB / `edit` 锚点不唯一时,标题回退成**多行纯文本**;平台标题 15px 且不保留换行 | `src/index.ts`(`hasHunks ? summary : detail.text`)、`src/host/enrich.ts`(读不到即 `null`) | 所有 ask 路径的 `displayReason` 不含 `\n`;新建文件按 `before = ''` 出全 `+` hunk |
| F2 | `apply_patch` 首个 update **不带 `@@`**、`*** Add File` / `*** Delete File` 解析不出 hunk(平台格式明确允许) | `src/host/patch.ts` 只在 `@@` 处开 hunk;平台 `dsh-fs-patch` README「First update without `@@`」 | 三类补丁都产出 hunk,单测覆盖 |
| F3 | 中文界面标题是英文:`displayReason` 只给 `en` | `src/index.ts`(summary/merge)、`assets/screenshots/zh/approval.png` | 同时给 `{en, zh}`;`+0 -0` 之类零值省略 |
| F4 | 标题计数取自**截断后**的 hunk,大改动少报且不提示 | `src/index.ts` `tally(detail.hunks)` | 截断时带 `≥`/`…`,或按完整 diff 计数 |
| F5 | 单文件 `apply_patch` 标题没有文件名(`files.length > 1` 才加) | `src/index.ts` | 单文件也显示路径 |
| F6 | 主题 token 名在平台**不存在**(`--dsw-alias-diff-*` / `text-link` / `bg-secondary`),颜色永远走 hex;浅色主题 12px 正文对比度不足 | app.asar 全量扫描 0 命中;真实 token 为 `--dsw-alias-file-diff-added/deleted-marker/-gutter/-bg` | 换真实 token;正文用 `label-primary/secondary`,marker 只给符号与行号 |
| F7 | 审计保 200 条、详情只留 40 条:第 41 条起点击**静默无反应**;无展开指示;`tab.noDetail` 定义了却没用 | `src/host/ledger.ts` `MAX_ENTRIES`/`MAX_DETAILS`、`src/client/approval-detail.tsx`(空文本 `return null`) | 明确空态 + chevron + `aria-controls`;或让两个窗口对齐 |
| F8 | 长行 `break-all` 任意断词、详情与卡片双层滚动;`<pre>` 里套 `<div>`;折叠按钮 title 硬编码英文 | `src/client/approval-detail.tsx` | `white-space:pre` + 横向滚动(或 `overflow-wrap:anywhere`);合法 DOM;文案本地化 |
| F9 | 文档/截图与实现不一致(截图 README 仍写 0.6.0 行为) | `tools/screenshot/README.md`、`README.md` 已知限制 | 文档描述与代码一致 |

另有两项**发布门**验证(需要真机,当前未做):

- **U1 首次使用入口**(已解决):平台的行配置页只能由插件注册。0.6.2 注册了
  `plugins.row.config`(`@jiyr0119/dsh-write-gate#write-gate`),经 `configForms` 读写 `enabled` /
  `rememberApprovals` / `previewChars` / `detailChars` 并写入 profile patch;没有设置服务的组合仍可
  退回手改 `cordis.patch.yml`。是否真机可见仍需 U2 确认。
- **U2 真机矩阵**:3 预设(ask / workspace-write / danger-full-access)× 6 场景(新建文件、edit、
  带 `@@` 与不带 `@@` 的 patch、拒绝、记忆、详情与审计下钻、与 auto-review 叠加)。

退出标准:用例 ≥112;typecheck / build / smoke 绿;真机矩阵写进 `docs/design.md §7`;截图按默认设置重拍;
不改变任何判决语义。

### 2.2 0.7.0 — 信任与控制 · 规模 M · ✅ v0.7.0

目标:第一次使用就能成功,并且用户管得住已经给出的授权。全部是只读或内存态能力,不写工作区文件。

**交付状态**:四项已交付 —— `status()` 四态诊断、会话授权可见/撤销(含闸门视图同步)、审计 JSON 导出、
逐文件折叠与 hunk 编号。仍待:auto-review 真机组合验证与 5 人可用性测试(属 U2 真机矩阵的一部分)。

- **`status()` 诊断 + 三态空态**(未启用 / 策略 `never` / 无会话 / 无 Remote):回答"为什么没弹窗";
- **会话授权可见 / 撤销**:`SessionLedger` 的授权目前是 `WeakMap<session,…>`,要按 sessionId 索引并监听
  `session/disposed` 清理,再暴露一个内存态 Remote mutation;关闭 `rememberApprovals` 时清空而不是"忽略";
- **审计导出 / 复制**(JSON):内存态是刻意的取舍,导出是唯一可留存的证据;
- **逐文件摘要 / 折叠 / hunk 编号**:`DiffHunk.path` 与 `byFile` 已就位,随 F2 一起才有意义;
- **auto-review 组合真机验证**:两插件都 `prepend`,`next()` 先行,顺序未在真机确认。

退出标准:新 Remote 方法都有 strict codec + client smoke;撤销立即生效;导出可回读;真机矩阵覆盖
启用路径 / 诊断 / 撤销 / 导出;用例 ≥130。

### 2.3 1.0.0 — 证据门 · 规模 M

不靠功能数量,靠证据:3 预设真机矩阵全绿;≥5 名外部用户连续使用 ≥2 周;≥1 个外部 issue 闭环;
中英文档与截图和实现一致;DSH 0.3 兼容(0.8.0 起 engines 为 `^0.3.0-rc.1`,0.2.x 不再加载)。
0.10.0 已把审计导出升级为带 diff 的完整证据文件,但真机矩阵与外部使用证据仍未采集。

### 2.4 已判定不做:hunk 级裁剪执行(原 0.7)

原计划(用户在卡片里勾选 hunk,Host 裁剪补丁后再执行)**不可实现**,是平台契约问题:

- `tools/pre-execute` 是判决 waterfall,不是入参改写点:创建执行对象时 `snapshotJsonValue(exec.arguments)`
  + `deepFreeze`,派发时 `tool.execute(exec.arguments, exec)`;
- `PreToolDecision` 只有 `allow | deny | cancel | ask`,注释原文 *Input rewriting is excluded because
  arguments are already logged and presented*(`dsh-tools/src/contracts.ts:366-379`);
- 审批结果闭集 `allowed-once / rejected / cancelled / unavailable`,卡片能力是 `onAllow / onReject`;
- `apply_patch` 在 base 组合里默认关闭,`write`(全量 content)与 `edit`(单次 old→new)没有可裁剪的补丁。

唯一可能的形态是「部分审批 → 插件 deny 并让模型只重发选中 hunk」,代价是打破「插件从不 deny」、
审计对语义矛盾、并需要保真补丁解析;需 spike 与产品签字,暂不承诺。

### 2.5 什么证据会改变排序

1. 出现 ≥2 条独立"装了没反应/没有弹窗"→ U1 与诊断立刻前置;
2. 真机确认 `conversation.approval.detail` 未组合 → 结构化详情全量不可见,优先级转向纯文本可读性;
3. 浅色主题对比度实测失败 → F6 升为 hotfix;
4. 狗粮显示多文件 `apply_patch` 占比高 → 逐文件折叠/编号提前;
5. 出现 ≥2 次"能不能只应用部分 hunk"的自发诉求 → 启动「引导重发」spike(仍需平台路线);
6. 7 天内没有任何外部反馈 → 冻结新功能,只做维护与 0.6.2。

### 2.6 发布后 72 小时观察(本地可见信号,不依赖遥测)

- 干净 profile 安装 0.6.1:能否找到"把它打开"的路径,3 预设下是否弹窗;
- 真机矩阵与截图对比(默认 `previewChars: 400` / `detailChars: 4000`);
- 客户端 console 不应出现 `[dsh-write-gate] … failed` / `remote mount failed`;
- 审计展开空白 = 详情缓存淘汰或 Remote 失败;
- npm 下载与 GitHub issue 趋势(发布日峰值不能当采用证据;仓库当前 0 star / 0 issue);
- 下次 main push 的 CI:playwright 作为 devDependency 是否带来安装告警。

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
