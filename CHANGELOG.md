# Changelog

## [0.9.0] - 2026-12-15

### 变更 Changed — 界面重做

- **一套视觉系统**:三个界面统一到注入式样式表(`src/client/ui.ts`,类前缀 `wg-`)。只用平台 token;
  4px 栅格;三种字号(13 界面 / 12 等宽 / 11 元信息);状态色只表达语义,不做装饰。此前是逐处内联样式,
  尺寸与颜色各写各的。
- **卡片标题改成一句话**:`Edit src/lib/auth.ts · +7 −2`(多文件 `Patch 2 files · +5 −1`;无法生成
  diff 时 `· preview only`)。工具名按语言本地化,措辞从日志式的 `write-gate: edit … · 1 hunk · +7`
  改成用户可读的动宾句 —— 平台卡片本身已经说明了「谁在问」。
- **diff 重做**:文件头吸顶、目录名淡出 + 文件名加粗、每文件 `+a −b` 统计、hunk 头去掉 `#n`、
  双行号栏 + 等宽标记列;两轴滚动(此前长行会在卡片边缘被直接裁掉,看不到行尾)。
- **审计 tab 重做**:标题 + 图标按钮(刷新 / 导出)、状态块(结论 + 一句可操作说明)、授权区块、
  `最近记录` 分组;行 = 时间 / 工具 / 路径 / 结果,结果按语义着色,可展开行内联同一份 diff;
  空态给出下一步而不是一句「暂无内容」。
- **配置页**:表单分段、字段说明与输入框对齐;写入仍由 `configForms` 做 revision 校验。

### 修复 Fixed

- **截图链路适配 React 19**:React 19 不再提供 UMD,harness 原来 `<script src="…/react.production.min.js">`
  会 404。新增 `tools/screenshot/vendor.ts`,由 tsdown 打成 `.cache/vendor.js` 提供 `window.React` /
  `window.ReactDOM`,截图重新从 `lib/client.js` 实拍。
- harness 的断言改用新类名(`.wg-hunkhead` / `.wg-line`),折叠验证仍在;新增 `scene=config`,
  把行配置页也纳入实拍(插件详情页外壳 + 真实表单),配置页的复选框改用自绘样式,不再依赖浏览器原生外观。

### 测试 Tests

- 122 个用例(新增 `test/ui.test.ts`:diffstat 文本与结果配色);host/client 冒烟、`tsc --noEmit` 通过;
  10 张截图(中英各 5)按新界面重拍。

### 未改动 Unchanged

- Host 侧决策逻辑、审计记录、授权与 Remote 协议完全未动;本次只改渲染与卡片文案。

## [0.8.0] - 2026-12-15

### 变更 Changed

- **适配 DSH 0.3.0**:`engines.dsh` 由 `>=0.2.2-rc.5 <0.3.0-0` 改为 `^0.3.0-rc.1`。旧范围把 0.3.0 整条线
  挡在外面,平台会以 `incompatible-version` 拒绝加载;新的 caret 区间接受 `0.3.0-rc.1` 及其后的 0.3.x
  预发布(含 rc.2/rc.3)与正式版,同时仍然拒绝 `0.4.0`。**0.2.x 的 DSH 不再加载本插件**。
- **开发依赖对齐运行时**:`@deepseek-ai/cordis` `~4.2.0`、`@deepseek-ai/dsh-typert-protocol` `^0.3.0-rc.1`、
  `@deepseek-ai/schemastery` `^3.20.0` —— 与 0.3.0 安装树里的副本一致,避免两套 Typert 标识与两套 schema。
- **客户端跑在 React 19**:`react`/`react-dom` 与 peer 依赖改为 `^19.3.1`,`@types/react` 改 `~19.3`;
  客户端 bundle 依旧只 `require` 平台模块表里的 react / react-dom,不内联任何 React 副本。

### 修复 Fixed

- **插件入口不再返回 ledger**:0.3.0 的 Cordis 把插件 `apply()` 的返回值当作 effect 收集,不是 disposer
  的对象会直接抛 `TypeError: Invalid effect`,整条 row 激活失败。真机日志是
  `write-gate (@jiyr0119/dsh-write-gate): TypeError: Invalid effect` —— 只改 `engines.dsh` 能过版本检查,
  但插件随后立刻挂掉。`apply()` 现在返回 `void`,测试与 host 冒烟改走导出的 `installGate()`,
  冒烟里新增一条「`apply()` 必须无返回值」的断言防回归。

### 已核对 Verified

按 `docs/upgrade-guide` 的 v0.2.2-rc.5 → v0.3.0-alpha.1 逐条比对,下列接缝在 0.3.0-rc.1 上未变,
因此 0.8.0 没有行为改动:

- Host:`tools/pre-execute` 仍是 waterfall,`ToolExecution` 仍带 `callId/name/arguments/agent/signal`;
  `ask` 决策仍接受 `reason` 与本地化 `displayReason`;`ctx.on(..., { prepend: true })` 仍有效。
- Host 审计:`approval/asked`(`id`/`callId`)、`approval/decided`(`id`/`outcome`)载荷不变;
  `ctx.approval.overrideOf(session)` 与 `config.policy` 仍在,闸门折叠策略的方式继续成立。
- Host 预览:`ctx.fs.resolve/stat/readText` 与 `ctx.workingDirectory.ensure` 签名不变,`FsInfo` 仍是
  `{ version, type, size? }`。
- Client:`sidebarRightTabs.register`(`id/kind/priority/title/guide`,另加可选的 `patterns/canOpen`)、
  `sidebar.right.pane.tab` 与 `.title`、`conversation.approval.detail`、`plugins.row.config` + `configForms`、
  `ctx.remote.$mount(contribution)` 的贡献物形状、客户端包 `window.__ModuleLoader__.load({ id, factory })` 格式
  全部照旧。
- Client 主题:审计 tab 与详情用的 `--dsw-alias-label-tertiary`、`-state-*`、`-file-diff-*`、`-border-l3`
  在 0.3.0 的产品包里仍在使用,颜色不会退回硬编码兜底。

### 测试 Tests

- 117 个用例、`tsc --noEmit`、host/client 冒烟在 0.3.0 的依赖集下全绿;
  `test/assembly.test.ts` 改为断言新的引擎区间形状。

## [0.7.0] - 2026-12-03

### 新增 Added

- **`writeGate.status` 诊断**:按会话返回 `enabled` / `tools` / `allowPaths` / 两个预算 /
  `rememberApprovals` / 实际审批策略 / `canPrompt` / 已记住的授权。审计 tab 顶部据此直接回答
  「为什么没弹窗」(未启用 / 策略 `never` / 还没有调用路由到会话 / 已就绪)。
- **`writeGate.revoke` 授权撤销**:列出本会话的 `(tool, path)` 授权并逐条撤销;撤销会同时清掉闸门的
  检查视图,同一路径的下一次调用立刻重新询问。授权此前只存在于 `WeakMap<session, …>`,现在按 sessionId
  建索引(上限 64 个会话),测试覆盖「撤销后再问」。
- **审计导出**:右侧栏一键导出本会话审计 JSON(时间 / 工具 / 路径 / 结果 / callId / files)。
  审计只在内存里,导出是唯一的留存手段。
- **逐文件折叠与 hunk 编号**:详情按文件分组,文件头显示 `+a -b`,每个 hunk 带 `#n`,文件与 hunk
  都可折叠(`aria-expanded`)。

### 变更 Changed

- 审计 tab 的可展开行补 `▸/▾` 与 `aria-controls`;状态行用 `state-success / state-warn` 语义色。
- 审计行、授权行与详情都改用平台真实 token;截图与 README 同步。

### 测试 Tests

- 117 个用例(新增 `status` / `revoke` 4 例);client smoke 断言 `audit,detail,revoke,status` 四个方法
  与 status/revoke 载荷;截图按新面板重拍。

## [0.6.2] - 2026-12-03

### 新增 Added

- **行配置页**:注册 `plugins.row.config`(`@jiyr0119/dsh-write-gate#write-gate`),经平台 `configForms`
  读写 `enabled` / `rememberApprovals` / `previewChars` / `detailChars`,写入 profile 的 Cordis patch。
  此前插件没有任何设置入口 —— 装完后 `enabled` 只能手改 `cordis.patch.yml`,这是首次使用最大的卡点。

### 修复 Fixed

- **标题永远单行**:新建文件、无 `ctx.fs`、>96 KiB、`edit` 锚点不唯一等回退路径不再把多行预览塞进
  15px、不保留换行的平台标题;新建文件的 `write` 现在按 `before = ''` 生成整段 `+` hunk。
- **无 `@@` 的补丁也有结构**:首个 update 不带 `@@`(平台格式明确允许)、`*** Add File`、
  `*** Delete File` 都会合成隐式 hunk,标题与详情不再退化为纯文本。
- **标题本地化**:`displayReason` 同时给 `en` 与 `zh`(如 `写入闸门: edit a/b.ts · 1 处改动 · +7`),
  零值(如 `-0`)不再出现;与 auto-review 合并时只扩展下游已提供的 locale。
- **截断计数标为下限**:详情被预算截断时标题显示 `≥3 hunks` / `≥+12 -8`,不再少报。
- **单文件补丁带路径**:`apply_patch` 只有一个文件时标题也显示文件名。
- **配色改用平台真实 token**:`--dsw-alias-file-diff-added/deleted-marker|-gutter|-bg`、
  `state-success|warn|error`、`label-secondary|tertiary`、`border-l3`、`bg-l2`;0.6.1 用的名字在平台上
  不存在,颜色一直走 hex 回退,浅色主题对比度不足。
- **审计下钻不再静默**:Host 只保留最近 40 份预览,第 41 条起展开会显示「这次调用没有捕获到预览」;
  行首增加 `▸/▾` 与 `aria-controls`,Remote 缺失时给出明确文案。
- **长行按 unified diff 惯例横向滚动**(`white-space: pre`),不再任意断词;`<pre>` 里嵌套 `<div>`
  的非法结构改为 `<div>`;折叠按钮文案本地化并补 `aria-expanded`。

### 文档 Docs

- README(en/zh):安装后**在插件页打开该行的配置页**启用,并保留无设置服务时的 `cordis.patch.yml` 方案;
- 截图按默认设置重拍,标题与 toaster 一致;`tools/screenshot/README.md` 同步新行为。

### 测试 Tests

- 113 个用例:新增隐式 hunk(无 `@@` / Add File / Delete File)、新建文件全 `+` hunk、单行标题与
  本地化文案、截断 `≥` 标记;smoke 断言行配置页注册与「标题不含换行」。

## [0.6.1] - 2026-12-03

### 新增 Added

- **卡片标题与详情分离** — 审批标题不再携带整段 diff,收敛为一行「工具 + 目标 + hunk/行数」摘要;
  diff 只走卡片的 `conversation.approval.detail` 槽位。平台按 15px 渲染标题且不保留换行,旧行为等于把
  同一份 diff 显示两遍、且标题不可读。
- **`detailChars` 设置(默认 4000,400–20000)** — 结构化 hunk 的字符预算与 `previewChars` 解耦。默认
  400 的旧行为会在第 6 行左右截断 0.6 的结构化详情,让旗舰能力在默认配置下退化。
- **逐 hunk 文件归因** — `DiffHunk` 新增 `path`;`apply_patch` 的多文件补丁在详情里按文件分组,
  `write`/`edit` 的 hunk 也带目标路径。
- **审计下钻** — `AuditEntry` 新增 `callId` / `files`;审计 tab 点条目即可展开当次 diff,
  `apply_patch` 条目显示涉及的文件列表。
- **审计自动刷新** — tab 每 2 秒重读一次(此前只在挂载与手动刷新时读取,侧栏 `keepMounted` 会让
  「等待决定」的状态停住);达到 200 条上限时提示。

### 变更 Changed

- 下游已有 ask(与 `dsh-experimental-auto-review` 叠加)时,也捕获结构化详情与审计条目:此前只写
  `{text}` 文案,导致卡片详情退化、审计缺行、`rememberApprovals` 学不到授权。
- `mergeAsk` 现在把预览追加到下游提供的**每个** locale 键,不再只写 `en`(中文界面此前看不到叠加文案)。
- `writeGate.detail` 载荷新增 `summary`;client codec 相应校验新字段。
- 详情槽位字号 11→12px、配色改用主题变量并保留 hex 回退、折叠按钮补 `aria-expanded`、滚动区可聚焦、
  截断时明确提示「只显示一部分」。

### 测试 Tests

- 106 个用例:新增详情/文案预算分离、逐 hunk 路径、审计 callId/files、下游 ask 捕获详情与授权 4 组;
  smoke 覆盖「标题保持一行」与「详情带 path 的 diff」。

### 决策 Decisions

- **0.7「hunk 级裁剪后执行」不立项**:`tools/pre-execute` 只返回判决,入参在瀑布前已 `snapshotJsonValue`
  并 `deepFreeze`,`PreToolDecision` 也没有承载替代入参的字段(官方注释:Input rewriting is excluded)。
  平台不提供「部分允许」通道,审批结果闭集为 `allowed-once/rejected/cancelled/unavailable`。
  详见 `ROADMAP.md`。

## [0.6.0] - 2026-12-01

### 新增 Added

- **结构化 diff 详情** — 审批卡片里的详情从「着色纯文本」升级为结构化 hunk:
  - `host/diff.ts` 先产出 `DiffHunk`(`context` / `add` / `del`,带旧/新行号),再由同一份数据渲染标题用的纯文本,
    两处不会漂移;
  - `host/patch.ts` 新增 `parsePatchStructure()`:把补丁拆成文件 + hunk,平台弱编号(裸 `@@`)时按游标顺延;
  - `PreviewDetail`(`text` + `hunks` + `files` + `truncated`)存入 ledger,`writeGate.detail` 原样返回;
  - 客户端双栏行号、每个 hunk 可折叠、超预算标 `…`;结构缺失(旧 Host / 无 diff)时退回纯文本。

### 变更 Changed

- 审批卡片标题仍显示纯文本 `displayReason`;结构化数据只走详情槽位,两者同源。
- client 的 `detail` codec 现在校验 `hunks` / `files` / `truncated`,坏载荷会被拒绝而不是半渲染。

### 测试 Tests

- 101 个用例:diff hunk 的行号/截断/与文本渲染一致性 4 例,补丁结构 3 例,ledger 结构化预览 2 例。
- `smoke-client`:额外用真实 codec 解析一条带 hunk 的 detail 载荷与一条 audit 载荷。

## [0.5.0] - 2026-12-01

### 新增 Added

- **浏览器半区** — 从 Host-only 变成 Host + Client:
  - **审计 tab**(右侧栏):列出本会话被闸门问过的调用(时间、工具、路径)与结果
    (等待决定 / 已放行 / 已拒绝 / 已取消 / 通道不可用 / 会话内已放行);
  - **审批卡片 diff 详情**:注册平台的 `conversation.approval.detail` 槽位,把 Host 算好的 diff
    按 `@@` / `+` / `-` 着色渲染(等宽、可滚动);
  - 两者都通过插件自建的 `writeGate` Typert Remote(`audit` / `detail`)读取,平台只静态挂载内置 namespace,
    所以契约由本插件手写 contribution 挂载。
- **`host/ledger.ts`** — 原来只管授权的状态机扩展成会话账本:一次折叠同时维护「授权」与「审计记录」,
  并缓存最近 40 次预览供卡片详情使用,均带上限。

### 变更 Changed

- 构建产出两个 bundle:`lib/index.js`(Host ESM)与 `lib/client.js`(浏览器 CJS 闭包,交给
  `window.__ModuleLoader__`);`package.json` 增加 `dsh.client`、`exports["./client"]` 与 `react` peer。
- vitest 增加标准装饰器预转译(与 tsdown 同一套插件),否则 `@Remote` 在测试里是语法错误。
- `pnpm smoke` 现在跑两份:Host 行为 + Client bundle 挂载。

### 测试 Tests

- 94 个用例:ledger 的授权/审计/上限 13 例,装配断言改为「Host bundle + Client 半区」。
- `scripts/smoke-client.mjs`:用桩 `window.__ModuleLoader__` 加载真实 bundle,断言 tab 定义、
  `sidebar.right.pane.tab` / `.title` / `conversation.approval.detail` 三个槽位,以及 `audit` / `detail`
  两条 Remote 描述符。

## [0.4.0] - 2026-12-01

### 新增 Added

- **会话内记忆授权** — 新设置 `rememberApprovals`(默认 `false`)。打开后,同一 `(session, tool, path)` 被
  放行过一次,本会话内不再重复询问。平台只给 `allowed-once`(没有 allow-always),所以这份记忆由插件自己
  承担:它不去复制平台的 `serviceAsk`,而是订阅 `session/event`,从已提交的 `approval/asked` /
  `approval/decided` 审计对里学习;只在 `allowed-once` 时落成授权,拒绝/取消不收。`apply_patch` 一次动多个
  文件,永不记忆;授权是内存态(`WeakMap`),不落盘,重载或换会话即失效。

### 变更 Changed

- 新增 `host/grants.ts`(纯状态机):call id → 审批 id → 结果两段关联,带容量上限,不依赖 Cordis 即可单测。
- 设置项变为 5 个,均仍为 `.volatile()`。

### 测试 Tests

- 89 个用例:新增授权状态机 8 例、监听器的「记住/拒绝后重问/不跨会话/开关关闭仍问/`apply_patch` 不记忆」5 例。
- `smoke`:追加「已放行的工具+路径在同会话内不再询问」。

## [0.3.0] - 2026-12-01

### 新增 Added

- **真 diff 预览** — 审批文案不再是「新内容前几行」,而是 old→new 的行级 unified diff:`write` 覆写与 `edit`
  都会读当前文件、按意图算出结果,再渲染带 `@@ -a,b +c,d @@` 与上下文行的 hunk。新增 `host/diff.ts`
  (纯函数:前后缀裁剪 + LCS,超界退化为整体替换块)。
- **`apply_patch` 的路径白名单** — 从 `*** Update File:` / `*** Add File:` / `*** Delete File:` /
  `*** Move to:` 解析全部路径,全部命中 `allowPaths` 才整体放行;预览里列出本次补丁涉及的文件。
- **有界读取** — 每次 diff 前先 `stat`(`ctx.fs`),超过 96 KiB、非普通文件、二进制、读取失败或超过
  1.5 s 一律回退到旧的摘要预览;读取只在「下游已放行、确实要问用户」时才发生,且随 `exec.signal` 取消。
- **`no change` 提示** — 目标内容与将要写入的内容一致时,文案直接说明,不再渲染空 hunk。

### 变更 Changed

- 预览逻辑拆成 `host/diff.ts`(行 diff)、`host/patch.ts`(补丁解析/预览)、`host/enrich.ts`(读文件 + 组装),
  仍全部是纯函数或注入端口的模块,不依赖 Cordis 即可单测。

### 测试 Tests

- 76 个用例:新增 diff 引擎(裁剪/插入/宏块退化/预算/CRLF)、补丁解析与预算、enrich 的读写回退与超时、
  监听器的 diff 集成与「下游拒绝时不读文件」。
- `smoke`:追加「可读目标被 diff」与「补丁全部命中白名单则放行」两条。

## [0.2.1] - 2026-12-01

### 修复 Fixed

- **非交互审批策略下不再静默失败** — `danger-full-access` 预设把会话策略固定成 `approval: never`,平台会在
  不弹窗的情况下把 `ask` 判成 `rejected`(模型看到的是「用户拒绝了工具」,而用户根本没被问)。现在用公开的
  `approval.overrideOf(session)` 读取会话策略,不是 `ask` 就让行,与「永不 fail-closed」的承诺一致。
- **`apply_patch` 预览读错字段** — 平台 schema 的补丁文本在 `input` 里,不是 `patch`;此前预览永远退化成
  JSON 转义后的单行文本。两个字段现在都接受,真实入参能显示补丁头与行数。
- **不再吞掉下游的 ask** — 当 `next()` 已经返回 `ask`(例如 auto review 拒绝后请用户决定)时,保留它的
  `reason` 与文案,只把本插件的预览追加到 `displayReason`,不再整体覆盖。
- **路径白名单不能被 `..` 绕过** — `docs/../.env` 之前会命中 `docs/**`;含 `..` 段的路径现在一律不免审批。
- **`displayReason` 按契约传本地化文本** — 由裸字符串改为 `{ en: … }`,与 `dsh-tools` 的
  `PreToolDecision` 对齐(纯字符串虽被客户端原样接受,但不符合契约)。

### 变更 Changed

- glob 语义修正:`a/**/b` 只跨整段目录,不再匹配 `a/xb`。
- 预览截断不再切断 UTF-16 代理对(emoji)。
- 移除 `exports["./src/*"]`:它指向未随包发布的文件。

### 测试 Tests

- 42 个用例:新增监听器组合用例(策略判定、下游 ask 合并、`apply_patch` 真实入参),以及 `..` 穿透、
  `a/**/b` 边界、代理对截断。
- `smoke`:8 条路径(pass / ask / allowlist / 穿透路径 / disabled / headless / 非交互策略 / 补丁预览)。

## [0.2.0] - 2026-12-01

### 新增 Added

- **tag 驱动的 npm 发布** — 推 `v*` tag 即触发 test / typecheck / build / smoke,校验版本一致后用 OIDC
  trusted publishing + `--provenance` 发布。
- **ROADMAP.md** — 已核对的能力边界、下一步(hunk 级审阅、基线比较、分支信息、大 diff)与明确不做的事。

## [0.1.0] - 2026-12-01

### 新功能 Features

- **写入前审批** — 挂在 `tools/pre-execute` waterfall 上,对 `write` / `edit` / `apply_patch` 返回 `ask`,
  由平台审批席位交给用户放行或拒绝;其它工具原样放行。
- **有限预览** — 审批文案带行数/字节与内容摘要(`+` 新增、`- 旧 / + 新`、补丁头),按 `previewChars` 截断。
- **路径白名单** — `docs/**`、`*.md` 这类 glob,后缀感知,兼容相对/绝对路径。
- **组合而非覆盖** — 先 `next()`,下游拒绝优先且不弹窗。
- **默认关闭** — 装上不拦任何调用,需在设置里显式开启。

### 安全 Safety

- 没有 approval 服务或没有 agent 时**让行**,不 fail-closed。
- 本插件自身从不 deny。

### 测试 Tests

- 25 个用例:策略解析(含 volatile getter)、glob 匹配、预览构造与截断、Config 默认值、装配一致性;
- `smoke`:加载构建产物,用桩上下文驱动监听器覆盖 pass / ask / allowlist / disabled / headless 五种路径。
