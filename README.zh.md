# dsh-write-gate

[English](README.md) | **中文**

<!-- badges:start -->
[![License](https://img.shields.io/github/license/Jiyr0119/dsh-write-gate)](LICENSE)
[![CI](https://github.com/Jiyr0119/dsh-write-gate/actions/workflows/ci.yml/badge.svg)](https://github.com/Jiyr0119/dsh-write-gate/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@jiyr0119/dsh-write-gate)](https://www.npmjs.com/package/@jiyr0119/dsh-write-gate)
[![npm downloads](https://img.shields.io/npm/dt/@jiyr0119/dsh-write-gate)](https://www.npmjs.com/package/@jiyr0119/dsh-write-gate)
![DSH](https://img.shields.io/badge/DSH-0.3.0--rc.x-4c8dff)
[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com)
<!-- badges:end -->

<p align="center">
  ⭐ 顺手留颗 Star，作者能高兴一整天 &nbsp;·&nbsp; <a href="https://github.com/Jiyr0119/dsh-write-gate">行，给你一颗 Star</a>
</p>

**DeepSeek Harness** 的写入前审批闸门。它挂在平台的 `tools/pre-execute` waterfall 上,在工具真正执行之前
把 `write` / `edit` / `apply_patch` 变成一次审批询问。

> 状态:**默认关闭**。装上不会拦任何东西,要在设置里打开;它自己从不拒绝 —— 放行与否由平台的审批席位
> (你熟悉的 composer 接管界面)交给用户决定。浏览器半区是只读的:审计 tab 与详情槽位都可以缺失,
> 不影响闸门本身。

## 真实运行面板

![真实运行面板:DSH 0.3.0-rc.3 里的写入闸门](assets/screenshots/zh/live-panel-dsh-0.3.0-rc.3-v0.10.2.png)

*真实运行实拍(非夹具):DSH **0.3.0-rc.3** Web 在隔离 profile 中运行(1280×800 深色、中文界面),右侧栏打开本插件 v0.10.2 的「写入闸门」标签;图上标注了包名与版本。*

## 历史截图

*历史截图——早期版本的组件渲染与固定夹具(中文界面):*

![DSH 里的写入闸门:带结构化 diff 的审批卡片与审计 tab](assets/screenshots/zh/overview.png)

*闸门在 `edit src/lib/auth.ts` 真正执行前把它拦住:平台审批卡片接管输入区,右侧栏同步显示审计 tab。*

<details>
<summary><b>更多截图</b> · More screenshots</summary>

![带结构化 diff 的审批卡片](assets/screenshots/zh/approval.png)

*审批卡片:同一处改动以结构化 hunk 呈现 —— 文件头吸顶并带 `+a −b` 统计、旧/新行号双栏、`+` 绿 / `-` 红、文件与 hunk 都可折叠、两轴可滚。上方那一行标题是本插件的 `displayReason`(`Edit <path> · +7 −2`);diff 只进这个详情槽位。*

![apply_patch 审批](assets/screenshots/zh/patch.png)

*`apply_patch` 没有单一 `file_path`,所以预览就是补丁本身:每个涉及的文件一段,它们必须全部命中白名单,闸门才会安静放行。*

![审计 tab](assets/screenshots/zh/audit.png)

*审计 tab:一行状态说明「为什么没弹窗」、本会话已记住的授权,以及每次询问与结果;点开一行就地在同一份 diff 里查看。*

![行配置页](assets/screenshots/zh/config.png)

*该行的设置页:两个开关与两个字符预算,直接经平台的 `configForms` 服务写入。*

以上为历史截图,每一处界面的内容都由真实组件 + 固定夹具渲染,[`tools/screenshot/`](tools/screenshot/) 生成(`pnpm screenshots`);窗口外壳是仿制,里面装的就是实际发布的那份代码。当前真实运行实拍见上方「真实运行面板」。

</details>

## 它能做什么

- **拦截三个写文件工具** — `write`、`edit`、`apply_patch` 可配置;其它工具原样放行。
- **在询问里带真 diff** — `write` 与 `edit` 会读当前文件,渲染有界的行级 unified diff
  (`@@ -a,b +c,d @@` + 上下文行):问题从「要写入什么」变成「改了什么」。新建文件、超大/二进制/读不到
  的目标,或慢盘,一律回退到紧凑摘要。
- **路径白名单** — `docs/**`、`*.md`、`src/generated/**` 等;匹配会按路径后缀尝试,所以
  `/repo/docs/a.md` 这类绝对路径同样覆盖;用 `..` 爬出目录的路径永远不匹配。补丁则要求它点名的**每个**
  文件都命中白名单才放行。
- **与其它策略叠加** — 先调用 `next()`;如果下游(权限预设、auto review)已经拒绝或取消,保持它的判决、
  不弹窗;下游已经在 ask 时保留它的理由,只把本插件的预览拼上去。
- **只有显式勾选「记住」才会记住授权** — 平台的工具审批卡片只会返回 `allowed-once`;本插件不会把这一次
  放行自动升级成会话授权。打开 `rememberApprovals` 后,卡片详情槽位才会出现「本会话内记住这个工具与
  文件」勾选框;只有用户勾选并放行的调用才会形成授权。授权绑定「会话 + 规范化工作目录 + 工具 + 路径 +
  目标文件 stat 指纹」(`dev`、`ino`、`size`、`mtimeNs`、`ctimeNs`);每次命中前都会重新 `lstat`
  目标,任一字段变化都视为不同文件、重新询问:切换工作目录会清空本会话授权,目标被删除重建(即使文件
  系统复用了 inode,例如 ext4)或变成符号链接后都不再命中;由于指纹包含大小与时间戳,记住之后文件发生
  任何变化(包括刚获批的写入本身)也会重新询问;`apply_patch` 永不记忆。
- **审计 tab** — 右侧栏一个 tab,列出闸门问过什么、每次怎么结束(等待决定 / 放行 / 拒绝 / 已记忆);
  每行可展开当次 diff,顶部状态行直接回答「为什么没弹窗」(未启用 / 策略 `never` / 还没有调用),
  本会话记住的授权可以逐条撤销,整份记录可导出 JSON,**连同捕获的 diff 一起导出** —— 导出的记录能说明
  当时要改什么,而不只是「发生过一次审批」(数据只在内存里)。
- **审批卡片里的 diff 详情** — 详情槽位把同一处改动渲染成结构化 hunk:按文件分组并显示 `+a -b`、
  hunk 带编号、旧/新行号双栏;文件和 hunk 都可折叠。
- **永不静默失败** — 没有审批通道、没有 agent,或审批策略不是交互式时,让行并记一条降级放行;
  但**读不到审批策略**是另一回事:写入会被拒绝(fail-closed),工具体不会执行。

## 安装

```bash
dsh plugin --profile web add -w @jiyr0119/dsh-write-gate
```

> 需要 **DSH 0.3.0-rc.1 或更高的 0.3 线版本**(`engines.dsh: ^0.3.0-rc.1`,同时接受 0.3.0-rc.2 /
> 0.3.0-rc.3 与 0.3.x)。DSH 0.2.x 会在版本检查处拒绝本版本 —— 那边请留在 0.7.0。

然后在**插件**页启用 `write-gate` 这一行,再打开它的**配置**页把 `enabled` 打开 —— 它默认是关的。
(没有设置服务的组合仍可退回 profile 的 `cordis.patch.yml`,直接改这一行的 `config`):

```yaml
- id: write-gate
  name: '@jiyr0119/dsh-write-gate'
  config:
    enabled: true
```

> 闸门只在**交互式审批策略**下才会有弹窗。权限预设 `danger-full-access` 对应 `approval: never`,它会在不
> 弹窗的情况下直接拒绝每个请求 —— 本插件此时让行,而不是让你的写入变成莫名其妙的 `APPROVAL_REJECTED`。
> 想要真正弹窗,请把权限预设切到 `workspace-write`(或任何 `approval: ask` 的预设)。

> 桌面应用独占自己的 profile,请通过应用内插件管理器安装,而不是 CLI。

## 设置

| 字段 | 默认 | 含义 |
|---|---|---|
| `enabled` | `false` | 总开关 |
| `tools` | `["write","edit","apply_patch"]` | 需要审批的工具名 |
| `allowPaths` | `[]` | 免审批 glob(`docs/**`、`*.md`、…) |
| `previewChars` | `400` | 审批文案里纯文本回退预览的字符预算 |
| `detailChars` | `4000` | 卡片详情槽位里结构化 diff 的字符预算 |
| `rememberApprovals` | `false` | 允许审批卡片显示显式的「记住」勾选框;授权绑定会话 + 规范化 cwd + 工具 + 路径 + 目标 stat 指纹,不覆盖 `apply_patch` |

六个字段都是 `.volatile()`,改了即时生效,无需重挂载。

### 看不到弹窗?

打开右侧栏的 **写入闸门** tab,顶部状态行会说明原因。闸门只在「这次调用真的能问到人」时才询问:

1. 插件已启用(`enabled: true`,默认是关的);
2. 工具在 `tools` 里,且路径没有被 `allowPaths` 覆盖;
3. 会话审批策略是 `ask` —— 如果是 `never`(`danger-full-access` 预设),平台会不弹窗直接拒绝,
   闸门只能让行,审计 tab 也会是空的。

另外确认这次调用真的在写文件:只读操作和 `bash` 之类的写入不在闸门范围内。

## 工作原理

```
模型调用 write/edit/apply_patch
        │
        ▼
tools/pre-execute waterfall  ──►  本插件(prepend)
        │                          canPrompt():审批通道 + agent + `ask` 策略
        │                          planGate():工具过滤 → 白名单 → 摘要
        │                          先 next(),只有下游放行时才 ask
        │                          确认要问之后,才读目标文件并生成 diff
        ▼
approval 席位(ctx.approval)  ──►  平台审批 UI → 允许 / 拒绝 / 取消
        │
        ▼
工具执行,或模型收到拒绝原因
```

决策核心(`src/host/gate.ts`)是纯函数:工具过滤、glob 匹配、预览构造与截断。不依赖 Cordis 或 agent 即可测试。

## 安全模型

| 层级 | 行为 |
|---|---|
| 失败方向 | 结构性缺失(无审批服务、无路由会话、用户显式设 `never`)仍然放行,但审计记一条降级放行、面板显示红色「无法询问」降级条;读策略**异常**属于运行时失败,改为 fail-closed:拒绝写入,工具体不会执行 |
| 顺序 | 先 `next()`;下游拒绝优先且跳过弹窗,下游的 ask 保留原文案 |
| 预览预算 | `previewChars`(80–4000)限制纯文本回退;`detailChars`(400–20000)限制结构化 hunk |
| 预览读取 | 只有下游放行后才读一次目标文件;≤96 KiB、≤1.5 s、随 `exec.signal` 取消,任何失败都回退摘要 |
| 预览缓存 | 所有会话共享一个内存缓存:最多 512 份捕获的 diff、估算约 8 MiB,按最近最少使用淘汰;审计行离开 200 条窗口、会话销毁或全局预算吃紧时释放 |
| 截断告知 | 被预算截断的预览在卡片标题就写明(`预览已截断`,补丁还会写 `N 个文件(已显示 K 个)`);详情槽位在滚动区之前常驻提示「批准仍会应用完整改动」,并列出本次审批将写入的全部文件 |
| 记忆授权 | 只有「`allowed-once` + 卡片上显式勾选「记住」+ `rememberApprovals` 开启」才落成授权;键为「会话 + 规范化 cwd 摘要 + 工具 + 路径 + 目标 stat 指纹(`dev`、`ino`、`size`、`mtimeNs`、`ctimeNs`)」;每次命中前重新 `lstat`,任一指纹字段变化即重新询问 —— 包括复用 inode 的删除重建、文件被修改或刚获批的写入;cwd 变化清空;符号链接不命中;永不记忆 `apply_patch`;仅内存;绑定读 Host 本机文件系统,非本机执行 host 或不可读目标一律不记忆(每次询问) |
| 路径匹配 | 后缀感知的 glob;`*` 不跨 `/`,`**/` 只跨整段目录,`..` 永不匹配 |
| Remote 接口 | 所有 `writeGate` Remote 方法都只允许 owner:非 owner Peer(如 `share-viewer`)一律被 `write-gate/forbidden` 拒绝;`sessionId` / `callId` 仍由 owner 传入(见下方「信任边界」) |
| 范围 | 只拦截已启用且列在 `tools` 里的文件写入工具(`write` / `edit` / `apply_patch`);读取、shell 与其它写入一律放行 |

> 这是审批闸门,不是沙箱。用别的方式写文件的工具(例如 `bash` 的 heredoc)不在覆盖范围内;它做到的是让
> `write` / `edit` / `apply_patch` 在执行前可见,仅此而已。

### 信任边界与非目标

- **只拦列出的工具。** 只有 `write`、`edit`、`apply_patch`(或 `tools` 里配置的工具)会在工具体执行前被
  拦截。其它路径都不在本插件范围内:`bash` / `pwsh` 及任何 shell heredoc、重定向、`sed -i`、包脚本或
  `curl | sh`;`git` 操作;MCP 工具;插件或子代理代码;`tool-document`;以及未加入 `tools` 的
  `str_replace_editor`。这些路径的强制边界仍是平台的沙箱、权限与 auto review。
- **它是审批提示,不是内容过滤器或沙箱。** 卡片只展示有界预览(目标读取上限 96 KiB、1.5 s;
  `previewChars` / `detailChars` 限制文本;被截断时会明确提示并列出将写入的全部文件)。超过上限、二进制
  或读不到的目标只回退到摘要 —— 批准仍会应用完整改动,批准什么由你负责。`allowPaths` 按设计跳过询问;
  白名单 glob 若匹配到敏感文件,该文件会直接放行。
- **审计记录只在内存中,且只对 owner 开放。** 重启即失,每会话保留 200 条,共享约 8 MiB 的预览缓存,只能
  通过 owner 的 JSON 下载导出。每个 Remote 方法都在平台 `remoteAccess` 策略之上再拒绝非 owner Peer
  (`write-gate/forbidden`)。**残余风险(M12):** `audit(sessionId)` / `status(sessionId)` / `revoke(...)`
  仍接受 owner 传入的 `sessionId`,`detail(callId)` 仍接受 owner 传入的 `callId`;平台的
  `RemoteInvocation` 只暴露调用 Peer 与 principal,没有会话身份(一个 Peer 可持有多个会话),所以 owner
  自己多个会话之间的跨会话读取/撤销目前还无法绑定到「请求方会话」。不要把上述方法开放给非 owner
  principal;未来若要让别的角色查看审计,需要平台先提供会话级 Remote 绑定。

## 开发

```bash
pnpm install
pnpm test        # 280 个用例:策略、glob、diff、补丁解析、enrich、ledger、授权绑定、审计导出、展示元数据、Config、Remote、槽位注册
pnpm typecheck
pnpm build       # lib/index.js(Host ESM)+ lib/client.js(浏览器 bundle)
pnpm smoke       # Host:pass / ask / allowlist / 穿透路径 / disabled / headless / 非交互策略 /
                 # 补丁预览 / diff / 补丁白名单 / 显式记忆绑定;Client:tab、槽位与 Remote 挂载
pnpm screenshots # 用 lib/client.js 重新渲染 assets/screenshots/{en,zh}(用你本机已装的 Chrome)
```

平台事实(`exec` 形状、判决形状、`ask` → approval 的路径、浏览器半区)见 [`docs/design.md`](docs/design.md);
已交付与下一步见 [`ROADMAP.md`](ROADMAP.md)。README 里的截图由 [`tools/screenshot/`](tools/screenshot/)
生成:一个只在本机跑的夹具,把构建产物挂进仿制的 DSH 窗口里。

## 已知限制

- 卡片标题保持一行(工具、目标、hunk 与行数):平台按 15px 渲染且不保留换行。diff 本身走卡片的详情槽位,
  只有平台把 `conversation.approval.detail` 组合进来才有 —— 没有它就是受 `previewChars` 限制的纯文本回退,
  而不是坏掉的卡片。预览被预算截断时,标题直接写「预览已截断」,计数用「至少 +3 −1」而不是没有解释的 `≥`;
  详情槽位首屏再提示一次「批准仍会应用完整改动」,并列出本次审批将写入的全部文件 —— 包括 diff 被整份
  截掉的文件。
- `apply_patch` 的入参是补丁而不是 `file_path`:预览就是补丁本身(列出并校验涉及的文件),而不是拿当前文件
  重建出来的 diff。
- diff 需要目标可读:超过 96 KiB、二进制、文件系统慢或出错、或该 profile 没有 `ctx.fs` 时,显示摘要预览。
- 审计 tab 与卡片详情属于浏览器半区:需要右侧栏与审批卡片都在组合里。它们是只读的,缺失也不影响闸门本身。
- 卡片详情是对平台自身 `conversation.approval.detail` 占位的 **shadow**:该槽位是 `single`,平台内置占位在
  优先级 `0`,`slot` 只渲染优先级数字最小者。因此本插件以显式负优先级(`-1`)注册 —— 用 `0` 会让
  bundle 加载顺序决定谁在 boot 时崩溃;负优先级在任何顺序下都与内置占位共存,且仍然赢得渲染。
- 本插件填的槽位的声明方包 —— `@deepseek-ai/dsh-client-ui-approval`、
  `@deepseek-ai/dsh-client-ui-plugin-manager`、`@deepseek-ai/dsh-client-ui-sidebar-right` —— 已写进
  `dsh.client.inject`,让它们的 bundle 先加载。那些条目只排 **bundle 加载**,不排 `apply()`:槽位声明
  仍可能晚于本插件 apply,所以注册走 `slots.inject()` 的声明等待,同格冲突只留痕跳过、不抛错。
  组合里缺某个 owner 包时,该槽位永远不会被声明,对应界面保持隐藏,插件其余部分不受影响。
- 闸门从不假装自己能询问:没有审批服务、没有可路由会话、或会话策略为 `never` 时,写入仍会继续(这是
  profile 的结构性事实),但审计里会多一条 `allowed-degraded` 并写明原因,面板显示红色降级条
  「本会话无法请求审批;写入会直接落盘」,不再复用 idle 文案。**读不到**审批策略是另一回事:写入会被
  拒绝并给出本地化错误,面板标为降级/fail-closed,不会有任何内容落盘。
- 每个会话的审计记录只保留最近 200 条。捕获的 diff 存放在**所有会话共享的一个内存缓存**里:最多 512 份、
  估算约 8 MiB,按最近最少使用淘汰。某条 diff 会在它的审计行离开 200 条窗口、所属会话结束、或共享缓存
  需要腾出空间时释放 —— 所以在同时有很多忙碌会话的 profile 里,列出的条目可能已经没有对应的 diff。
  导出会写出全部条目与仍在缓存里的 diff(`stats.previews` 计数,`stats.entriesWithoutPreview` 标出
  没有 diff 的条目数);需要让证据留存到会话之后,请在会话结束前导出。
- 审批完全交给平台席位:如果会话的审批策略是 `never`,根本没有弹窗可弹,此时插件让行而不是把调用判死。

<!-- family:start -->
## DSH 插件系列

同一作者（@jiyr0119）的其余插件（GitHub · npm）：

- [任务舱 · Mission Deck](https://github.com/Jiyr0119/dsh-mission-deck) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-mission-deck) — 会话级任务卡：冻结验收、记录证据、stale 校验、关闭校验
- [工作区文件检索 · Workspace Explorer](https://github.com/Jiyr0119/dsh-workspace-explorer) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-workspace-explorer) — 右侧栏文件树、搜索、@ 引用与冲突检测编辑
- [Git 审阅 · Git Review](https://github.com/Jiyr0119/dsh-git-review) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-git-review) — 右侧栏逐文件 diff、按 hunk 暂存提交
- [本地服务控制台 · Service Console](https://github.com/Jiyr0119/dsh-service-console) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-service-console) — 发现本地端口与服务，安全查看/停止/重启
- [插件起步模板 · Plugin Starter](https://github.com/Jiyr0119/dsh-plugin-starter) · [npm](https://www.npmjs.com/package/@jiyr0119/dsh-plugin-starter) — 原生插件 Host/Client 脚手架与构建测试模板
<!-- family:end -->

## 许可

MIT © 2026 Jiyr0119
