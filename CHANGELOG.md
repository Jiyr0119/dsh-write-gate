# Changelog

## [0.10.9] - 2026-12-25

**设置页新增「给一颗 Star」引导。** 设置页 `ConfigPanelView` 底部（表单与错误提示之后）新增独立 Star 区：一行本地化提示 `star.ask` + 外链 CTA `star.cta`，指向本仓库 GitHub 主页并在新标签页打开（`target="_blank"` / `rel="noreferrer"`）；纯前端外链，不发请求、不写文件、不触发 Remote，加载中、命名空间不可用与只读降级时同样可见。样式加在 `src/client/ui.ts` 的 `wg-star-*` 规则中，沿用现有设计 token，窄宽度可换行，CTA 带 `:focus-visible` 焦点环。中英词典补充 `star.ask` / `star.cta`；`README.md` 与 `README.zh.md` 顶部新增居中 Star CTA。测试新增 7 例（Star CTA 渲染与属性、位置、中文词典、各状态可见性、词典文案、样式与 README CTA），总数 **291 → 298**；`build`、`typecheck`、`test`、`smoke` 通过。

## [0.10.8] - 2026-12-25

**适配 DSH 0.3.0-rc.5（适配最新 RC）。** 平台 devDependency `@deepseek-ai/dsh-typert-protocol` 升到 `^0.3.0-rc.5`；核对 rc.4→rc.5 的 Host 事件、审批席位、客户端槽位与 Typert Remote 契约，本插件用到的接口无变化；`engines.dsh` 保持 `^0.3.0-rc.1`（接受 0.3.0-rc.5）。`build`、`typecheck`、`test`（291 例）、`smoke` 通过。

## [0.10.7] - 2026-12-22

**适配 DSH 0.3.0-rc.4（适配最新 RC）。** 平台 devDependency 升到 DSH 0.3.0-rc.4；测试与类型检查通过。

## [0.10.6] - 2026-12-22

**UI 规范统一：** 轮询失败且已有审计快照时，错误条标明「显示的是上一份审计」并保留旧数据。

## [0.10.5] - 2026-12-22

**0.10.5 = UI 规范统一（无功能变更）。** UI 统一：warn 兜底色统一为 #f59e0b；README 补 Awesome 徽章。

## [0.10.4] - 2026-12-18

### 修复 Fixed — 客户端热更新后旧样式滞留

- **根因**:`src/client/ui.ts` 的 `injectStyles()` 只判断同 id 的 `<style>` 是否存在,存在即返回。
  客户端 bundle 热更新后旧 `<style id="dsh-write-gate-styles">` 仍留在页面上,新 bundle 直接跳过,
  CSS 改动要整页刷新才生效。类名是静态 `wg-*`,旧规则不会失效,表现为「旧样式滞留」而非丢样式。
- **改法**:`injectStyles()` 找到同 id 标签时比较 `textContent` 与当前 `CSS`,不一致则原地替换;
  不存在时才创建并 append。重复调用保持幂等,不堆叠标签;无 `document` 时仍直接返回、不抛错。
- **测试**:`test/ui.test.ts` 新增 3 例(先红后绿):预置旧内容 style 标签后调用 `injectStyles()`,
  断言 `textContent` 变为当前 `CSS`、标签仍唯一且重复调用不堆叠;无标签时创建唯一标签;
  无 `document` 环境不抛错。测试总数 **288 → 291**;`build`、`typecheck`、`test`、`smoke` 全绿,
  `lib/` 重建。版本升至 **0.10.4**。

## [0.10.3] - 2026-12-18

### 修复 Fixed — ext4 上「删除重建」仍命中旧授权(CI 2 例失败)

- **根因**:0.10.2 的文件身份只取 `lstat` 的 `dev:ino`。Linux ext4 在 `unlink` 后新建文件会复用
  inode 号,删除后重建的目标因此得到与旧授权相同的 `dev:ino`,授权仍被命中、闸门不再询问。CI 的
  `test/grant-binding.test.ts:66` 与 `test/listener.test.ts:419` 两例即因此失败(macOS 本地不复用
  inode,所以本地为绿)。
- **改法**:`src/host/grant-binding.ts` 将文件身份改为 stat 指纹,包含 `dev`、`ino`、`size`、
  `mtimeNs`、`ctimeNs` 五个字段(时间戳取文件系统实际记录的纳秒精度);`identity` 形如
  `file:dev=…:ino=…:size=…:mtimeNs=…:ctimeNs=…`。每次下游放行后、命中授权前都重新解析 cwd 并
  `lstat` 目标、重算 key,任一字段变化都得到不同 key、重新询问;因此删除重建(即使复用 inode)、
  原地修改、变符号链接都会失效。未存在的新文件改绑父目录的 stat 指纹(`absent:dev=…`)。
- **取舍**:没有改用「内容摘要 + 路径」。内容摘要需要在每次命中前读完整个目标文件,而本插件对目标
  的 I/O 有界(预览最多读 96 KiB、1.5 s);stat 指纹只多一次 `lstat`,对所有文件大小都是常数开销。
  代价是 `size`/`mtimeNs`/`ctimeNs` 也进入键:记住之后目标发生任何变化(包括刚获批的那次写入本身)
  下一次都会重新询问;授权只在目标自批准后未被改动时命中。残余:在时间戳粒度很粗的文件系统上,
  同一 inode 内、同大小、同时间戳刻度的不同内容重建理论上仍可能得到相同指纹;检查 key 到工具体
  真正落盘之间的 TOCTOU 窗口不变。
- **测试**:`test/grant-binding.test.ts` 与 `test/listener.test.ts` 的删除重建场景改用改变 size 与
  显式 `utimes` 构造,不再依赖文件系统是否分配新 inode;新增 `test/grant-fingerprint.test.ts`
  用 mock 的 `lstat` 验证同 `dev:ino` 下 `size` / `mtimeNs` / `ctimeNs` 任一变化(以及 `dev`/`ino`
  变化)都会重新询问;新增同 inode 原地追加、仅改 mtime 的端到端用例。host 冒烟同步显式 `utimes`。
  测试总数 **280 → 288**。
- **文档与文案**:README / README.zh 的「记住授权」说明、安全表与 `docs/design.md` §3.2/§4/§5、
  `ROADMAP.md` 同步为 stat 指纹与「任一变化重新询问」;审批卡片「记住」提示(中英)同步说明
  「文件未变化时才命中、任何变化(含刚获批写入)都重新询问」;版本升至 **0.10.3**。

## [0.10.2] - 2026-12-18

### 安全加固 Security

- **M8 会话授权语义收紧**:平台工具审批卡片只会返回 `allowed-once`(没有「记住」按钮,也没有
  allow-always),此前打开 `rememberApprovals` 后本插件会把一次「允许」静默升级为本会话内同一
  「工具 + 路径」的永久授权,且键不含工作目录与文件身份。现在:
  - **只有显式勾选「记住」才会形成授权**。`rememberApprovals` 开启时,审批卡片详情槽位显示
    「本会话内记住这个工具与文件」复选框(24px 命中区、11px 说明、`aria-describedby`),勾选经新
    Remote `writeGate.remember({ callId, remember })` 写回 Host;只有 `allowed-once` **且**该次
    调用被显式勾选**且**设置仍开启时,`approval/decided` 才落成授权。只点「允许」始终只放行一次,
    下一次同路径写入仍会询问。`apply_patch`、符号链接/目录/不可绑定目标与未知 `callId` 不提供
    「记住」。与 Allow 点击竞态的勾选由最多 64 条的 `recent` 集合兜底,且只在显式勾选时生效。
  - **授权键绑定 cwd 摘要与目标文件身份**:新增 `src/host/grant-binding.ts`,
    键为 `tool\0path\0cwdHash\0identity`。`cwdHash` 是 `realpath(会话 cwd)` 的 SHA-256 前 16 位;
    `identity` 是 `lstat` 的 `dev:ino`(文件系统不提供 inode 时退化为 `size:mtime`),未存在的新文件
    绑定父目录 `absent:<dev:ino>`。符号链接目标永不记忆。
  - **命中前重新 `lstat`**:每次下游放行后才重新解析 cwd 并 `lstat` 目标、重算 key,再查授权;
    因此同路径换 cwd、删除重建、变成符号链接都会得到不同 key 而重新询问。会话事件
    `working-directory/change` / `workspace-root/change` 会清空该会话全部授权与待定「记住」意图。
  - **关闭设置即清空**:`rememberApprovals` 关闭时,状态查询与下一次受拦调用会清空已有授权与待定
    意图,不再只是「忽略但仍列出」;已被 `revoke` 的工具+路径会一次删除该路径下的全部绑定,授权
    列表按工具+路径去重显示。
  - **残余**(如实记录):`dev:ino` 理论上可能被文件系统复用;新文件首次写入后身份由 `absent:`
    变为 `file:` 会多问一次;key 检查到工具体落盘之间仍是平台 pre-execute 固有的 TOCTOU 窗口。
- **M12 Remote 调用方绑定**:`writeGate` 的 `audit` / `detail` / `status` / `revoke` / `remember`
  全部经 `principalOf(this.ctx.invocation)` 校验,非 owner Peer(如 `share-viewer`)一律返回
  `write-gate/forbidden` 且无副作用;格式异常的 invocation 也 fail-closed。`RemoteInvocation` 仅
  携带 Peer 与 principal、没有会话身份(一个 Peer 可持有多个会话),因此 `sessionId` / `callId`
  仍是 owner 传入的线值 —— **无法**真正绑定「请求方会话」;同一 owner 的多个会话之间跨会话读取
  仍属残余,已写入 README「信任边界」与 `docs/design.md` §4/§5,不向非 owner 开放。
- **授权相关文案与文档同步**:配置页 `rememberApprovals` 标签/说明、卡片「记住」与失败提示(中英
  双语)、`locale/*.json` 描述、README / README.zh 安全模型(明确只覆盖 `write`/`edit`/
  `apply_patch`;`bash`/`pwsh`/heredoc/重定向/其它写入工具与 MCP/插件代码不在范围内;不是沙箱或
  内容过滤器;预览有界、截断告知与 `allowPaths` 的边界)、`docs/design.md` §3.2/§4/§5 全部更新。

### 无障碍 AA

- **对比度**:移除本插件样式表内全部 `label-tertiary` 文本(浅色 `#81858c` 仅 3.7:1;现为
  0 处),diff 行号/符号/chevron/`+a −b` 统计全部改用 `label-secondary`(浅色 `#61666b`:白底
  5.80:1、diff 加行底 5.10:1、删行底 4.85:1、告警底 5.37:1,均 ≥4.5:1)。
- **状态色不再当正文**:浅色 `state-success-primary`(#22c55e,2.28:1)、`state-warn-primary`
  (#f59e0b,2.15:1)与 `state-error-primary`(#ec1313,4.498:1)都不达 11–12px 正文 AA。状态标题、
  审计结果文字、`+a −b` 与错误文案全部回 `label-primary`;语义改由 6px 状态点、降级条边框、
  错误左侧红线和文字本身承载。错误文案去掉红字、保留红色左边线 + `role="alert"`。
- **焦点/勾选 token**:`brand-primary`(实际解析为墨色)全部换成 `state-business-primary`。
- **行展开 Escape 收起**:审计行 `<li>` 上的 `onKeyDown`(抽成可测的 `collapseRowOnEscape`)在展开
  状态下按 Escape 会收起 diff、把焦点还给行按钮并阻止平台全局 Escape;未展开或其它按键不处理。
- **空态/加载 live**:抽出 `EmptyState` 加 `role="status" aria-live="polite"`;`ApprovalDetail`
  加载态 `role="status"`、失败态 `role="alert"`、无缓存态 `role="status"`。
- `.wg-chev` 9px → 12px;卡片新「记住」区 24px 最小命中高度;`prefers-reduced-motion` 已覆盖
  勾选框过渡。

### 测试与产物 Tests

- 新增 `test/grant-binding.test.ts`(9 例,真实临时文件系统:`realpath` cwd 摘要、`dev:ino`、
  删除重建、变符号链接、目录/缺失/新文件 `absent:` 绑定)与 `test/remote.test.ts`(6 例:
  owner 放行、非 owner 五个方法全部 `write-gate/forbidden` 且无副作用、畸形 invocation
  fail-closed、`remember` 显式勾选/关闭/坏入参)。
- 更新并扩充 `ledger` / `listener` / `status` / `ui` / `panel` / `approval-detail` 用例:仅
  `allowed-once` 不形成授权、显式勾选后才命中、同路径换 cwd 重新询问、删除重建/符号链接重新
  询问、新文件首次后多问一次、`working-directory/change` 清空、拒绝/取消不授权、撤销跨绑定、
  关闭设置清空、`apply_patch` 永不记忆;默认对比度 ≥4.5:1、状态色不作正文、Escape 收起、空态
  live、记住勾选框 DOM、加载 live。测试总数 **239 → 280**(只增不减,全部通过)。
- 更新 host/client 冒烟:显式勾选才记忆、仅 Allow 仍询问、重建后重新询问、cwd 变化清空授权;
  client 断言 `remember` Remote 描述符存在与编解码、`detail.remember` 传输。

### 文档 Docs

- **README：加入真实运行面板截图** — 中英文 README 新增「真实运行面板 / Live panel」小节,引用 DSH
  0.3.0-rc.3 隔离 profile 实拍(1280×800 深色、中文界面、v0.10.2),旧组件渲染图改标为历史截图;
  `screenshots.json` 与 `tools/screenshot/README.md` 同步登记。

## [0.10.1] - 2026-12-17

### 修复 Fixed — web 启动崩溃(P0)

- **详情槽位与平台同优先级注册,加载顺序决定谁崩**:`conversation.approval.detail` 是 `single`
  槽位,平台 `@deepseek-ai/dsh-client-ui-chat` 自身在优先级 `0` 注册(`ApprovalCommand`)。本插件
  此前同样不传优先级(默认 `0`),于是:平台先注册时本插件的异常被 `try/catch` 吞掉(富 div 详情其实
  **一直没生效**);本轮重装让 write-gate 的 bundle 先注册,`ui-chat`(required)在 boot 时抛
  `single slot "conversation.approval.detail" already has a registration at priority 0 …` → web
  启动崩溃。现在详情注册固定为显式**负优先级** `APPROVAL_DETAIL_PRIORITY = -1`:低于平台内置的
  `0`;槽位语义是「不同优先级可共存、最低者渲染」,所以任何加载顺序都不再冲突,且本插件的结构化
  diff 真正以 shadow 方式生效。
- **注册生命周期归本插件所有**:所有 `slots.inject(...)` 的 disposer 统一交给 `ctx.effect` 管理,
  dispose 时同时注销声明等待与条目;重复 `apply`(HMR/重载)先移除同单元格的旧注册再注册,不可能
  产生第二个同优先级注册。右侧栏 `sidebar.right.pane.tab` / `.title` 与 `plugins.row.config`
  都是 `keyed` 且键由本插件独占,平台不会占用这些单元格,因此保持默认优先级、只补生命周期。
  `SlotsLike.register` 的 options 类型补上 `priority?: number`。
- **回归测试**:新增 `test/slot-registration.test.ts`(11 例)与忠实复刻槽位语义的测试替身
  `test/slots-fake.ts`(`single`/`keyed`/`list` 同优先级 throw、最低优先级渲染、声明等待与
  dispose)。覆盖顺序 A(write-gate 先 → 平台注册不得抛错)、顺序 B(平台先 → 不抛错且 shadow
  生效)、重复 apply + dispose、dispose 取消未声明等待,以及 approval detail 优先级为负的断言。
  在修复前的代码上同一组用例 **5 例失败**(顺序 A 复现平台原样报错),修复后全绿。
- **声明槽位 owner 包**:`dsh.client.inject` 补 `@deepseek-ai/dsh-client-ui-approval`
  (app.asar 内 `registerFactory('conversation.approval.card', { children: {
  'conversation.approval.detail': { kind: 'single', scope: 'session' } } })` 所在包)和
  `@deepseek-ai/dsh-client-ui-plugin-manager`(`plugins.row.config` 的 `registerFactory`
  声明方)。注意:rc.3 的 `dsh.client.inject` 只决定 **bundle 加载/预取顺序**
  (`@deepseek-ai/dsh-client-modules` 的 `arriveGraphRow`;graph 排序只看 `external` 边,
  cordis entry 用 `{ name: id }` 创建),**不决定 apply 顺序** —— 声明顺序的兜底仍是
  `slots.inject()` 的声明等待 + 负优先级 + 冲突留痕跳过。缺包时该边被静默跳过,极简组合
  仍可激活(有回归用例)。
- **配置页 owner props 覆盖表单**:`<ConfigPanel>` 的 `{...props}` 曾排在 `form={form}`
  之后,`plugins.row.config` owner 传入的 `form`(`ConfigPageForm`,没有 `getSnapshot`)会覆盖
  本插件自己的 `configForms` face,打开配置页即 `getSnapshot is not a function` 崩页。现在
  `form` 放在 spread 之后固定生效;`ConfigPanel` 另加 `isConfigFormFace` 防御:拿到形状不对的
  form 时渲染只读降级文案(`config.unavailable`)而不是抛错。新增 DOM 用例:注入带 owner
  `form`/`view` 的 props 时不崩且仍渲染真实表单。
- **显式优先级 + 冲突不崩**:`sidebar.right.pane.tab` / `.title` 与 `plugins.row.config` 三个
  keyed 单元格显式写 `OWN_CELL_PRIORITY = 0`(自己的格子,不 shadow);`single` 的 approval
  detail 去掉无意义的 `key`。新增冲突守卫:同格同优先级已被占用时 `console.error` 留痕并跳过
  (含 `SlotRegistry.inject` 延迟声明回调内的冲突 —— 平台会把那里的异常 `queueMicrotask`
  重抛成未捕获异常,这正是 boot 崩溃形态),不再中止 `apply`;`contributeOnce` 让右侧栏 tab
  类型在重复 apply 时先 dispose 旧类型再注册,不再被 `tabs.register` 重名抛出遮蔽。

## [0.10.0] - 2026-12-17

### 新增 Added — 审计证据导出

- **导出的 JSON 带出 diff**:右侧栏的导出从「只有条目」升级为完整证据文件:
  `format` / `version` / `entries`(保持最旧在前)/ `previews`(按 `callId` 索引,
  有结构化 hunk 时给 hunk,否则给纯文本)/ `stats`(含 `entriesWithoutPreview`)。导出期间显示
  `已取 N/总数` 并可取消,完成后提示条数与 diff 数;单个预览读不到时保留该条目继续导出,
  而不是让整个文件失败。
- **预览缓存有界**:审计窗口仍是每会话 200 条;捕获的 diff 放进一个**跨会话共享的 LRU 缓存**
  (≤512 份、估算约 8 MiB),读/写都会刷新使用顺序。行被挤出窗口、会话 `session/disposed`、
  或全局预算吃紧时释放对应 diff。此前 64 个会话 × 200 条会常驻 12,800 份预览(默认预算约 108 MiB,
  上限预算约 566 MiB),且 README 承诺的「会话结束释放」并未实现。
- **展示元数据**:包根 `icon.svg`(36×36 家族线稿 + 蓝色放行勾)、`locale/en.json` 与
  `locale/zh.json`(标题 / 描述 / 详情路径)、`docs/DETAIL.md` / `docs/DETAIL.zh.md` 与
  `docs/preview.svg`;`exports` 增加 `./icon` 与 `./locale/*.json`,`files` 增加
  `icon.svg` 与 `locale`。插件管理器不再回退到 npm 包名、双语长描述和默认图形。

### 变更 Changed

- 导出文件名带会话前缀与本地时间戳,同一标签的多次导出不会互相覆盖或难以排序。
- 审计行改用 `callId` 作 React key:结果落定会改写行的时间戳,旧 key 会让行重挂载并丢焦点。
- 载入中、读取失败、导出中 / 成功 / 失败都有中英双语文案;读取、导出、撤销失败是**三个独立**的
  `role="alert"`(两秒轮询只清读取错误,导出/撤销失败不会被轮询吞掉);一个常驻的
  `aria-live="polite"` region 播报进度与成功;导出按钮的标签说明包含条数与 diff。

### 修复 Fixed(第二轮 UX 复验后)

- **必须修 · 截断 diff 的知情同意**:此前 `partial` 标签埋在 `.wg-diff` 滚动区底部、标题里的 `≥`
  没有解释;`apply_patch` 被预算截断时可能整份文件没显示却批准完整写入。现在:
  - 标题行直接写「预览已截断 / preview cut」,计数改成「至少 +3 −1 / at least +3 −1」,多文件补丁写
    「N 个文件(已显示 K 个)/ N files (K shown)」;
  - 详情槽位在滚动帧**之前**常驻告知条:批准仍会应用完整改动、实际显示的 diff 行数、M 个文件中的 K 个,
    并列出本次审批将写入的**全部文件**(含 diff 被整份截掉的文件);纯文本回退被客户端 40 行裁剪时同样告知;
  - `aria-describedby` 把 diff 区域关联到该告知条。新增 `test/approval-detail.test.ts` 的 DOM 断言
    (首屏位置、文件数/标题一致、完整文件清单)。
- **低 · N1 统计口径**:`toExportedPreview` 对缺 `text` 的 detail 返回 `null`,不再把空对象计入
  `stats.previews`;`stats.entriesWithoutPreview` 显式标出没有 diff 的条目。
- **UX · 导出过程**:进度 `N/总数` + 取消(`AbortSignal` 停止调度,取消不下载);导出按钮改
  `aria-disabled`(不再 `disabled` 丢焦点,完成保留按钮焦点);英文导出成功文案改为无单复数歧义。
- **UX · 播报/状态**:常驻 live region(先挂载后更新);切换会话清空 notice/错误/展开行;撤销失败用独立
  `action` 槽,不再被轮询清掉;`asked` 从灰色 idle 改为 warn 进行中。
- **UX · 可发现性**:工具栏 h2 改为「审计记录 / Audit trail」(tab 名保持「写入闸门」);导出按钮的
  title/aria-label 带条数;可展开审计行加 chevron;`aria-controls` 指向的详情容器保持挂载(收起时 `hidden`),
  不再悬空。
- **UX · 一致/证据**:状态色改用平台真实 token(`state-*-primary`,修掉三个不存在的 token);`tab.noDetail`
  文案改为「预览已被释放或未捕获」以匹配全局 LRU;README 中英、`docs/design.md`、`shared.ts` 注释同步。

### 修复 Fixed(独立验证后)

- **严重 · `apply_patch` 路径解析与平台不一致**:`host/patch.ts` 原以 `^\*\*\* ...` 匹配文件头,
  不容忍行首空白;而平台批解析器(`@deepseek-ai/dsh-fs-patch` 的 `parsePatch`)在上一操作是
  新增/删除(或补丁开头)时会裁掉整行两端空白。复现:补丁里先写 `*** Add File: docs/a.md`
  (命中 `docs/**` 白名单),再写缩进的 `  *** Add File: src/evil.ts`;平台会写两个文件,
  闸门只解析到 `docs/a.md`,于是整份补丁被放行 —— 白名单被绕过。现在按平台规则扫描:
  非 update 段允许行首空白,update 块内部缩进行按 hunk 正文处理(平台只裁行尾);
  CRLF 归一化;`*** Move to:` 目的地与重复路径/无 hunk 头的补丁都覆盖。无法归因到路径时
  `planGate` 仍然审批(fail-safe),并加了「宽白名单 + 无法归因补丁仍审批」的回归用例。
- **中 · 预览缓存无全局上限、无会话清理**:全局条目/字节预算 + LRU 淘汰 + `session/disposed`
  时 `SessionLedger.forgetSession` 清理该会话的审计、预览、授权与挂起问答;README(中英)、
  `docs/design.md` 与 CHANGELOG 的缓存描述同步为实际实现。
- **低 · 导出失败提示被轮询清掉**:`panel.tsx` 拆出独立 `exportError`,两秒轮询只清读取错误,
  导出失败保留到下一次导出;补组件级 DOM 断言(`renderToStaticMarkup` 的 alert 节点)与轮询解耦用例。
- **低 · 导出用普通对象做 callId 键**:`audit-export.ts` 改用 null 原型累加器 + `Object.hasOwn`,
  `constructor` / `__proto__` / `toString` 三个键都能导出并随 JSON 往返;`collectPreviews` 同样修复。
- **低 · icon 墨迹超出家族光学范围**:盾牌围绕 (18,18) 等比缩至 0.9,实渲染墨迹从
  `6.25..29.75 × 4..31.63` 收到 `7.3..28.7 × 5.3..30.4`(5–31 内,stroke 2、双色调不变),
  24/36/56px 白底/`#14161A` 目检可读;`metadata.test` 增加按路径锚点+描边外扩计算的墨迹范围断言。

### 修复 Fixed(最终 UX 验收后)

- **P0-1 · 审批不可达时不再静默放行 / 谎报正常**:
  - 结构性缺失(无 approval 服务、无路由会话、用户显式把策略设为 `never`)保留放行,但 `SessionLedger`
    写一条 outcome `allowed-degraded` 的审计行(`reason` 写明「allowed without a prompt: …」),
    `writeGate.status` 新增 `degraded` / `degradedReason`;审计 tab 显示红色降级条「降级:本会话无法请求
    审批」+「写入会直接落盘」,不再复用 idle 文案。
  - 运行时失败(读 `approval.overrideOf` / `config.policy` 抛错)改为 **fail-closed**:返回本地化
    `deny`(中英),不调用 `next()`,工具调用体不执行;审计记 `unavailable` + 原因,status 标 `policy-error`,
    面板提示「在恢复前写入会被拒绝」。(`approval.request` 由平台在 ask 之后调用,失败时平台不会执行
    工具体;插件侧直接读取的席位接口就是策略读取。)
  - 测试:`listener` +5(结构性无席位/never 留痕、抛错 fail-closed 且 `next` 未调用、未受拦工具与关闭
    状态不误伤、无 session 时保持结构性)、`status` +2、`panel` +5(降级条 DOM 与 idle 文案互斥);
    `smoke-host` 新增两条真产物用例。
- **P0-3 · 配置页与撤销的 AA**:
  - `config-panel.tsx` 拆出纯 `ConfigPanelView`:加载态 `role="status"`(常驻 polite region)、保存失败
    `role="alert"`、数字输入越界挂 `aria-invalid` + `aria-describedby`(提示 + 错误文案)、保存成功走
    常驻 polite 播报「设置已保存」;新增文案 key `config.loading` / `config.saved`。
  - `ui.ts` 的 `.wg-ghost` / `.wg-hunkhead` 加 `min-height: 24px`;`panel.tsx` 撤销按钮补
    `aria-label="{撤销} {tool} {path}"`(抽出 `GrantList` 以便 DOM 断言)。
  - 测试:`config-panel` 6 个 DOM 断言 + `panel` 撤销可访问名;`ui.test` 钉住 24px 目标。
- **顺手项**:`locale/zh.json` 的 `meta.description` 半角 `,;:` 全部改全角;`ui.ts` 12 处 11–12px 信息性
  `label-tertiary` 文本改 `label-secondary`(浅色 3.7:1 → 5.8:1),仅保留 chevron / diff 行号 / diff 符号
  3 处装饰性 tertiary;README 中英「失败方向」与 Known limits、`docs/design.md` §2/§4 同步降级/fail-closed
  语义。

### 测试 Tests

- 221 个用例 / 16 个文件(三轮共 +64:第一轮 +27;第二轮 +16;第三轮 +21:listener 5、panel 5、
  status 2、ui 2、metadata 1、config-panel 6)—— 只增不减;`tsc --noEmit`、host / client 冒烟
  (新增降级放行与 fail-closed 用例)与构建通过。

### 未改动 Unchanged

- Host 判决、审批席位、记忆授权与 Remote 协议(`audit` / `detail` / `status` / `revoke`)未改;
  本次只扩展了导出的组合方式与本地保留窗口。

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
