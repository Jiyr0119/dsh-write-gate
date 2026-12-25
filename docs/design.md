# 设计:写入前审批闸门 / Design: a pre-write approval gate

> 目标版本:DSH 0.3.0-rc.1(本机 Desktop 安装)。以下事实都从安装包源码核对过,不是凭印象。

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
**不会弹窗,而是直接 deny**(`APPROVAL_UNAVAILABLE`)。第三种同样是静默拒绝的情形是**审批策略为 `never`**
(`dsh-user-approval` 在派发 answerer 之前就返回 `rejected`)—— 这三点决定了本插件的关键取舍。

**工具入参**(`dsh-tool-fs` 的 schema):

| 工具 | 参数 |
|---|---|
| `write` | `{ file_path, content }` |
| `edit` | `{ file_path, old_string, new_string, replace_all? }` |
| `apply_patch` | `{ input }`(补丁文本,不含单一路径) |

> `apply_patch` 的字段名是 **`input`** 而不是 `patch`;0.2.0 及更早按 `patch` 取,导致预览永远走 JSON 兜底,
> 已在 0.2.1 修正(两个字段都接受)。另注意 `dsh-base` 默认 `applyPatch: false`,即默认组合里这个工具根本
> 没注册,`tools` 里的第三项此时是空转。

## 2. 由此得出的设计决定

1. **默认关闭**(`enabled: false`)。装上就拦会让每轮对话都卡在审批上;要先在设置里显式打开。
2. **结构性缺失让行,但必须留痕**。闸门自己不承担“拒绝用户还没看过的东西”的责任,但也不能静默:没有
   approval 服务 / 没有可路由的 session / 用户显式把策略设为 `never` 时仍然 `next()`,同时向审计写一条
   `allowed-degraded`(含原因),`writeGate.status` 返回 `degraded: true` 与 `degradedReason`,面板显示
   红色降级条(不复用 idle 文案)。这是“用户显式选择的无审批”和“坏了没人知道”的分界。
3. **读策略失败 fail-closed**。`approval.overrideOf()` / `config.policy` 读取抛错属于运行时失败,不是结构性
   取舍:闸门返回本地化 `deny`(中英文案),**不调用 `next()`**,工具调用体不会执行;审计记一条 `unavailable`
   并写明原因,status 标 `policy-error`。`approval: never` 仍走第 2 条(让行 + 留痕),因为那是用户显式选择。
4. **会话内记忆授权(可选,默认关闭,且必须显式勾选「记住」)**。平台只提供 `allowed-once`,没有
   allow-always;审批的问答对会被追加进会话日志(`approval/asked` / `approval/decided`),而
   `session/event` 会在提交后把它们送出来。**`allowed-once` 本身不升级为会话授权**:用户还须在卡片详情
   槽位勾选「记住这个工具与文件」,且 `rememberApprovals` 开启,插件才记住「本会话 + 该工作目录 + 该
   工具与路径 + 该文件 stat 指纹(`dev`、`ino`、`size`、`mtimeNs`、`ctimeNs`)」;每次命中前重新
   `lstat`,任一字段变化即重新询问(包括删除重建复用 inode、文件被修改或刚获批的写入),cwd 变化清空,
   符号链接/`apply_patch` 不记忆,详见 §3.2。默认关闭:它换来的是少点几次,代价是同一文件之后的
   改动不再显形。
5. **先让下游判,再问用户**。`next()` 先跑;如果下游已经 deny/cancel,原样返回,不弹窗。这与 auto-review
   的写法一致,避免覆盖别人的策略。**下游已经在 ask** 时保留它的 `reason` 与文案,只把本插件的预览追加到
   `displayReason`(否则 auto-review"审阅拒绝 → 请用户决定"的理由会被吞掉)。

## 3. 策略(纯函数,已单测)

```
enabled        总开关(默认 false)
tools          需要审批的工具名(默认 write/edit/apply_patch)
allowPaths     免审批路径 glob(默认空;`docs/**`、`*.md` 这类)
previewChars   审批文案里纯文本回退预览的字符预算(默认 400)
detailChars    卡片详情槽位里结构化 diff 的字符预算(默认 4000)
```

- **后缀匹配**:`docs/**` 同时匹配 `docs/a.md`、`./docs/a.md`、`/repo/docs/a.md`、`C:\repo\docs\a.md`,
  因为模型给的是相对还是绝对路径不确定。
- **`..` 永不匹配**:后缀匹配会让 `docs/../.env` 看起来落在 `docs/**` 里,而它实际落在白名单外。含 `..`
  段的路径直接判为不在白名单内(宁可多问一次,也不放行)。
- **`**/` 只跨整段目录**:`a/**/b` 匹配 `a/b`、`a/x/b`,不匹配 `a/xb`(`*` 不跨 `/`,`**` 跨)。
- **`apply_patch` 逐路径白名单**:解析 `*** Update File:` / `*** Add File:` / `*** Delete File:` /
  `*** Move to:` 的全部路径;每个都命中 `allowPaths` 才整体放行。无法归因到路径的补丁仍然审批。
  空白容忍度与平台批解析器(`@deepseek-ai/dsh-fs-patch` 的 `parsePatch`)一致:上一操作是新增/删除
  (或补丁开头)时头部允许行首空白/缩进;update 块内部平台只裁行尾,缩进行属于 hunk 正文,不算头部。
  少认一个平台会执行的头部会绕过白名单,多认一行只是多问一次,因此方向永远偏保守。
- **预览**:`write` / `edit` 走真 diff(见 §3.1);拿不到可读目标时回退成摘要(行数/字节 + 前几行)。
  纯文本回退按 `previewChars` 截断,结构化 hunk 按 `detailChars` 截断;两处都不会把整个文件塞进审批条,
  截断不会切断 UTF-16 代理对(emoji)。
- **截断即知情**:预算截断只影响「看多少」,不影响批准会应用多少。标题行直接写「预览已截断」,计数用
  「至少 +3 −1」而不是裸 `≥`;多文件补丁写「N 个文件(已显示 K 个)」。详情槽位在滚动帧**之前**常驻一条
  告知:批准仍会应用完整改动、实际显示的 diff 行数/文件数,并列出本次审批将写入的全部文件(含 diff 被整份
  截掉的文件),`apply_patch` 不例外。

### 3.1 预览读取与 diff(0.3.0)

平台侧核对过的读取路径:

```js
const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal)   // 会话工作目录,绝对路径
const target = await ctx.fs.resolve(file_path, { cwd, signal })          // 相对路径以它为基准
const info = await ctx.fs.stat(target, signal)                           // { type, size?, version }
const text = await ctx.fs.readText(target, signal)                       // 整文件 UTF-8;二进制/超大抛错
```

- **只在要问的时候读**:先 `next()`;下游 deny/cancel 直接返回,一次 I/O 都不做。
- **硬边界**:`stat.size > 96 KiB` 放弃;读取与 `exec.signal` 用 `AbortSignal.any` 合并,再加 1.5 s 超时
  (超时用 race,不依赖后端实现 signal)。
- **失败即回退**:不存在、非普通文件、二进制、无 `ctx.fs`、抛错、超时,全部退回摘要预览 —— 预览质量
  永不成为工具失败的理由。
- **diff 算法**(`host/diff.ts`,纯函数):裁剪共同前后缀 → 中段 LCS(限 120k 单元格、单侧 ≤600 行)
  → 超界退化为「整体删除 + 整体插入」块 → 渲染 `@@ -a,b +c,d @@` 与上下文行,受预算约束。
- **`edit` 的意图推演**:按 `old_string` / `new_string` / `replace_all` 在旧内容上算出新内容;锚点不唯一
  或找不到时不做推演(回退摘要),不去猜工具会怎么匹配。

### 3.2 会话内记忆授权(0.4.0)

```js
ctx.on('session/event', (session, event) => grants.observe(session, event))
// 追问前:grants.noteAsk(exec.callId, session, key) —— key 由 resolveGrantBinding() 算出
// asked:  event.data = { id, callId, toolName }      → 用 callId 找到我们挂的 key
// decided:event.data = { id, outcome }               → allowed-once 且用户显式勾选「记住」才落成授权
// working-directory/change                            → 清空该会话的全部授权与待定勾选
```

- **键**:`(session, tool, path, cwdHash, identity)`,只对 `write` / `edit` 生效;`apply_patch` 一次动多个
  文件,永不记忆。`cwdHash` 是 `realpath(会话工作目录)` 的 SHA-256 前 16 位;`identity` 是目标文件的
  stat 指纹:`dev`、`ino`、`size`、`mtimeNs`、`ctimeNs` 五个字段(时间戳取文件系统实际记录的
  精度),形如 `file:dev=…:ino=…:size=…:mtimeNs=…:ctimeNs=…`。不只取 `dev:ino`,因为 ext4 等 Linux
  文件系统在 `unlink` 后会复用 inode 号,仅凭 `dev:ino` 无法区分删除重建前后的两个文件;`size` 与
  时间戳补上这一盲区。尚不存在的新文件绑定到父目录的同一组指纹(`absent:dev=…`)且首次写入落盘后
  身份由 `absent:` 变为 `file:`,下一次会再问一次。符号链接目标、目录、不可读目标不产生 key。
- **命中前重新绑定**:每次 `next()` 返回 `allow` 后,才 `workingDirectory.ensure` + `realpath(cwd)` +
  `lstat(target)` 重新算 key,再查 `allows(session, key)`;因此切换 cwd 后同一相对路径、文件被删除重建
  (即使复用 inode)、被原地修改、或替换成符号链接都会得到不同 key 而重新询问。因为指纹含 `size` 与
  时间戳,获批写入本身改变了目标,下一次对同一文件的写入也会重新询问。`working-directory/change`
  (以及 `workspace-root/change`)事件到达时 `clearGrants` 还会清空该会话的授权与待定「记住」意图。
- **`allowed-once` 不等于会话授权(M8)**:平台工具审批卡片只有「允许 / 拒绝」,`allowed-once` 是一次性
  放行;本插件不再把它自动升级。只有用户在卡片详情槽位显式勾选「记住这个工具与文件」——Host 经
  `writeGate.remember({ callId, remember })` 记下该 `callId` 的明确意图 —— 且当时
  `rememberApprovals` 仍为开启,`approval/decided` 的 `allowed-once` 才落成授权。未勾选、勾选后取消、
  设置关闭、目标变更/符号链接、`apply_patch` 或无法绑定的目标都只放行这一次。设置关闭时
  `describe`/下一次受拦调用会清空该会话已有授权与待定意图,而不是只忽略。
- **来源是日志而不是自己的调用**:闸门仍然返回 `ask`,由平台负责弹窗;这样不复制 `serviceAsk` 的语义
  (拒绝文案、`APPROVAL_*` 错误码、审计对都由平台写)。
- **内存态**:`WeakMap<session, Set<key>>`,会话销毁即可回收;按 sessionId 的授权索引与审计记录、预览缓存
  一起在平台 `session/disposed` 时由 `SessionLedger.forgetSession` 显式清理。重启/重载后重新询问
  (不落盘,失败方向安全)。
- **残余与取舍**:没有改用「内容摘要 + 路径」——那需要在每次命中前读完整个目标文件,而本插件对目标
  的 I/O 有界(预览最多 96 KiB / 1.5 s);stat 指纹只多一次 `lstat`,对任意大小都是常数开销。代价是
  指纹含 `size`/`mtimeNs`/`ctimeNs`:记住之后目标发生任何变化(包括刚获批的写入本身)下一次都会重新
  询问,授权只在目标自批准后未被改动时命中。在时间戳粒度很粗的文件系统上,同一 inode、同大小、同
  时间戳刻度内的不同内容重建理论上仍可能得到相同指纹(该威胁下需改用内容摘要)。新文件首次写入后
  身份从 `absent:` 变成 `file:` 会多问一次;检查 key 到工具体真正落盘之间仍有 TOCTOU 窗口(与平台
  pre-execute 自身一致);`remember` 与「允许」点击的竞态由 `recent` 短暂保留已 `allowed-once` 的
  callId 兜底,但只在显式勾选时生效。绑定读取 Host 本机 `realpath`/`lstat`;若会话运行在非本机执行
  host、或 cwd/目标对 Host 不可见,则不产生 key —— 该调用不可记忆、每次都询问(安全降级)。

## 4. 浏览器半区(0.5.0)

审批**决策**仍然完全由平台的 `ui-approval` 接管:插件只给 `reason` / `displayReason`,从不自己弹窗。
浏览器半区只做三件事(前两件只读,第三件写的是 profile 配置):

1. **审计 tab**(`sidebar.right.pane.tab`):本会话被闸门问过什么、结果如何。数据来自 Host 的
   `writeGate.audit` Remote;宿主侧的数据就是 §3.2 已经在折叠的那条事件流,再加上「因记忆而放行」的记录。
   0.10.0 起它的导出会把每条记录捕获的 diff(结构化 hunk,或没有 hunk 时的纯文本)一并写进 JSON。
   审计窗口每会话 200 条;捕获的 diff 放在跨会话共享的 LRU 缓存里(≤512 份、估算约 8 MiB),
   行被挤出窗口、会话 `session/disposed`、或全局预算不足时释放对应 diff。导出因此始终包含全部条目,
   但极多忙碌会话下个别条目的 diff 可能已被预算淘汰:`stats.previews` 是可用 diff 数,
   `stats.entriesWithoutPreview` 直接标出没有 diff 的条目数。导出期间显示 `已取 N/总数` 并可取消
   (`AbortSignal` 停止继续调度;取消不下载文件)。
1.5 **行配置页**(`plugins.row.config`,0.6.2):经平台 `configForms` 读写 `enabled` / `rememberApprovals` /
   两个预算,写入 profile 的 Cordis patch;没有设置服务的组合退回手改 patch。0.10.9 起页面底部附一条
   纯外链 Star 引导(`star.ask` / `star.cta`,新标签页打开本仓库 GitHub 主页),不发请求、不写文件、不触发 Remote。
2. **审批卡片里的 diff 详情**(`conversation.approval.detail`):`ui-approval` 的 `ApprovalCard` 在有
   `callId` 时会 `renderSlot('conversation.approval.detail', { callId })`(`src/client/ApprovalCard.tsx`),
   `slots.ts` 也声明了这个 child(`kind: 'single'`,`scope: 'session'`)。详情组件拿 `callId` 调
   `writeGate.detail`,渲染**结构化 hunk**(0.6.0):旧/新行号双栏、按 `+`/`-` 着色、每个 hunk 可折叠;
   拿不到结构时退回纯文本。0.7.0 起按文件分组、hunk 带 `#n`,文件与 hunk 都可折叠。截断时首屏告知条
   给出「仅显示前 N 行 / M 个文件中的 K 个」与完整写入文件清单;纯文本回退被 40 行客户端裁剪时同样告知。

   (0.7.0 另加两项:**状态诊断** `writeGate.status` —— 审计 tab 顶部据此解释「为什么没弹窗」;
   **授权撤销** `writeGate.revoke` —— 列出并逐条撤销本会话的 `(tool, path)`,撤销同时清掉闸门的检查视图。)
   状态诊断在 0.10.0 增加 `degraded` / `degradedReason`:结构性缺失显示红色降级条「本会话无法请求审批;
   写入会直接落盘」,读策略失败显示「在恢复前写入会被拒绝」;两者都不再借用「还没有受拦调用」的 idle 文案。
   0.10.2 起详情组件在 `remember.available` 时渲染显式「记住这个工具与文件」勾选框(24px 命中区、
   11px 提示、`aria-describedby` 指向说明),经 `writeGate.remember({ callId, remember })` 把用户意图
   写回 Host;`writeGate.detail` 返回 `remember: { available, requested }`。这弥补了平台工具审批卡片
   没有「记住」按钮的事实 —— Allow 永远只返回 `allowed-once`(M8)。`writeGate` 全部方法经
   `principalOf(ctx.invocation)` 校验为 owner-only:非 owner principal 一律 `write-gate/forbidden`
   (M12);但 `RemoteInvocation` 只带 Peer/principal、不带会话身份,故 `sessionId`/`callId` 仍是 owner
   传入的线值,跨会话读取在同一 owner 的多个会话间无法进一步绑定,作为残余记录在 README 与 CHANGELOG。

核对过、也写进取舍的三点:

- **平台只静态挂载内置 namespace**:第三方要用 Remote,得自己 `ctx.remote.$mount({ package, descriptors })`,
  契约按生成物的形状手写(严格 codec:`mode: 'strict'` + `create()`)。本插件照 `dsh-git-review` 的做法实现。
- **`displayReason` 仍是纯文本**:卡片标题显示的就是这段文本(审批面板的既有行为);结构化数据只走
  `writeGate.detail`,详情槽位用它渲染行号与折叠。两处内容同源(`host/enrich.ts` 一次算出两半),不会漂移。
- **单槽位按优先级 shadow,同优先级注册直接抛**:`conversation.approval.detail` 是 `single` 槽位,
  平台 ui-chat 自己在优先级 `0` 注册详情(`ApprovalCommand`);同一个单元格上第二个同优先级注册会
  throw(`... register at a different priority to shadow it (lowest renders)`),渲染取优先级数字
  最小者。所以本插件的详情注册固定为显式 `-1`(低于平台内置):任何 bundle 加载顺序都不再冲突,且
  结构化 diff 以 shadow 方式生效。若平台将来把内置注册挪到更低优先级,后果是本插件退回不渲染
  (不再崩),回归见 `test/slot-registration.test.ts`。
- **`dsh.client.inject` 只排加载,不排 apply**:rc.3 的平台实现里,`dsh.client.inject` 是 boot graph
  的 `inject` 边,`@deepseek-ai/dsh-client-modules` 的 `arriveGraphRow` 用它把依赖 bundle 先
  「拉到位」;graph 排序(`orderByModuleGraph`)只看 `external` 边,cordis entry 又以 `{ name: id }`
  创建,所以 **apply 顺序仍由 loader 行序决定**。把槽位声明方(`dsh-client-ui-approval`、
  `dsh-client-ui-plugin-manager`)写进 inject 是「代码先到位」的声明与 HMR 依赖,不是时序保证;
  声明时序的兜底是 `slots.inject()` 的等待。缺包时该边被静默跳过(`if (dependency !== undefined)`),
  极简组合仍能激活。
- **`plugins.row.config` 的 owner props 自带 `form`**:`PluginConfigViewProps = { view, form?:
  ConfigPageForm }`,其中 `form` 与 `configForms` 的 face 形状不同(没有 `getSnapshot`)。注册组件时
  必须让 `{...props}` 在前、自己的 `form` 在后,并对形状不对的 form 渲染只读降级,否则打开配置页即
  `getSnapshot is not a function` 崩页。
- **客户端拿不到历史审计**:`approval/asked` / `approval/decided` 是 log-only 会话事件,所以审计必须由
  Host 记录、经 Remote 读出,不能纯客户端实现。

浏览器半区不读文件、不写文件、不做决策(记住勾选只是把用户显式意图经 Remote 交给 Host);它可以整体
缺失(`noRemote` / 无侧栏 / 无审批卡片),Host 闸门不受影响。

## 5. 边界与风险

| 风险 | 现状 | 缓解 |
|---|---|---|
| 审批文案被截断 | 平台审批条宽度有限 | `previewChars` 可调;超长内容只显示摘要而不塞全文 |
| 每次 write 都问,打断 agent 长任务 | 默认关闭;可按路径免审批 | 先小范围打开(如只 gate `apply_patch`) |
| 与 auto-review / 权限预设叠加 | 两者都是 pre-execute 监听器 | 先 `next()` 再 ask,尊重下游判决;下游的 ask 保留原文案;必要时用 `prepend` 调顺序 |
| 无 approval 的 headless 组合 | 会 deny 而不是放行 | 本插件检测不到 approval 时直接让行 |
| 审批策略为 `never`(如 `danger-full-access` 预设) | ask 会被静默判成 `rejected` | 用 `overrideOf(session)` 读策略,非 `ask` 就让行;想弹窗需切到 `workspace-write` 预设 |
| 路径穿越绕过白名单 | 后缀匹配会放过 `docs/../.env` | 含 `..` 的路径一律不免审批 |
| 预览读取拖慢审批 | 每次要问的调用读一次目标文件 | ≤96 KiB、1.5 s 超时、随 `exec.signal` 取消;失败回退摘要 |
| 预览把库外文件内容带进审批条 | 只读工具自己要写的那个路径,且以会话工作目录为基准 | 读取失败/越界即回退;插件不遍历目录 |
| `apply_patch` 多文件 | 逐路径白名单已支持;预览仍是补丁文本 | 未命中白名单即整体审批,并在首行列出涉及文件 |
| 大文件 / 二进制 | 不做 diff | 摘要预览(行数/字节 + 前几行) |
| 记忆授权后同路径静默通过 | 只有 `allowed-once` + 用户在卡片显式勾选「记住」+ `rememberApprovals` 开启才形成授权;键绑定会话 + `realpath(cwd)` 摘要 + 工具 + 路径 + 目标 stat 指纹(`dev`、`ino`、`size`、`mtimeNs`、`ctimeNs`) | 默认关闭;每次命中前重新 `lstat`,任一指纹字段变化即重新询问(含复用 inode 的删除重建、文件被修改、刚获批的写入);cwd 变化清空;符号链接不命中;只记 `write`/`edit`,永不记 `apply_patch`;换会话或重启即失效;残余:粗粒度时间戳 + 同 inode + 同大小的重建理论上仍可能同指纹、新文件首次写入后会再问一次、检查到落盘的 TOCTOU |
| Remote 跨会话读取(owner 多会话) | 所有 `writeGate` 方法拒绝非 owner principal;但 `sessionId`/`callId` 由 owner 传入,`RemoteInvocation` 无会话身份 | 仅 owner 可达;不向非 owner 开放;若未来共享审计需平台会话级 Remote 绑定(M12 残余) |

## 6. 路线图

1. ~~**真实 diff 预览**~~ —— 0.3.0 已交付(§3.1)。
2. ~~**按路径解析 apply_patch**~~ —— 0.3.0 已交付(§3 末条)。
3. **会话级"本次全部放行"**:记住 `(session, tool, path)` 的放行,减少重复询问。
4. **审计面板**:右侧栏 tab 列出被 gate 的调用与判决(需要 Host 记录 + 客户端 Remote,类似 git-review)。
5. ~~**审批卡片内的自定义 slot**~~ —— 0.5.0 已用平台现成的 `conversation.approval.detail` 落地(§4)。
6. ~~**结构化的 diff 详情**~~ —— 0.6.0 已交付(行级数据过 Remote,双栏行号 + 可折叠 hunk)。
7. ~~**可留存的证据导出**~~ —— 0.10.0 已把审计 JSON 扩展为带 diff 的完整证据文件(§4)。

## 7. 验证现状

- `pnpm test`:280 个用例(策略、glob、diff 引擎、补丁解析、enrich 的读写回退与超时、ledger/授权
  绑定与显式记住、Remote 调用方绑定、审计导出、展示元数据契约、Config、监听器组合、无障碍 DOM)
- `pnpm typecheck` / `pnpm build`(host 53.0 KB + client 70.3 KB)/ `pnpm smoke`(加载产物、桩上下文跑通
  pass/ask/allowlist/穿透路径/disabled/headless/非交互策略/补丁预览/diff/补丁白名单/缩进补丁头/
  显式记住后命中、仅放行一次仍询问、重建/cwd 变化后重新询问)
- **未做**:真机开启后的完整审批走查(需要安装并打开开关)、与 auto-review 同时启用时的顺序验证
  (`danger-full-access` 预设下 auto-review 直接 `next()`,只有切到 `auto` 预设才会真正叠在一起)。
