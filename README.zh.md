# dsh-write-gate

[English](README.md) | **中文**

**DeepSeek Harness** 的写入前审批闸门。它挂在平台的 `tools/pre-execute` waterfall 上,在工具真正执行之前
把 `write` / `edit` / `apply_patch` 变成一次审批询问。

> 状态:**默认关闭、只有 Host 半区**。装上不会拦任何东西,要在设置里打开;它自己从不拒绝 —— 放行与否由
> 平台的审批席位(你熟悉的 composer 接管界面)交给用户决定。

## 它能做什么

- **拦截三个写文件工具** — `write`、`edit`、`apply_patch` 可配置;其它工具原样放行。
- **在询问里带上有限预览** — 审批文案包含紧凑预览:行数/字节 + 新内容前几行(`+ …`)、`edit` 的新旧两侧
  (`- 旧` / `+ 新`),或补丁头部。
- **路径白名单** — `docs/**`、`*.md`、`src/generated/**` 等;匹配会按路径后缀尝试,所以
  `/repo/docs/a.md` 这类绝对路径同样覆盖。
- **与其它策略叠加** — 先调用 `next()`;如果下游(权限预设、auto review)已经拒绝或取消,保持它的判决、
  不弹窗。
- **永不 fail-closed** — 没有审批通道或没有 agent(headless 运行)时直接让行,而不是把工具卡死。

## 安装

```bash
dsh plugin --profile web add -w @jiyr0119/dsh-write-gate
```

然后在 DSH 设置 → 插件 → Write Gate 里把 `enabled` 打开(默认关闭是刻意的)。

> 桌面应用独占自己的 profile,请通过应用内插件管理器安装,而不是 CLI。

## 设置

| 字段 | 默认 | 含义 |
|---|---|---|
| `enabled` | `false` | 总开关 |
| `tools` | `["write","edit","apply_patch"]` | 需要审批的工具名 |
| `allowPaths` | `[]` | 免审批 glob(`docs/**`、`*.md`、…) |
| `previewChars` | `400` | 审批文案里预览的字符预算 |

四个字段都是 `.volatile()`,改了即时生效,无需重挂载。

## 工作原理

```
模型调用 write/edit/apply_patch
        │
        ▼
tools/pre-execute waterfall  ──►  本插件(prepend)
        │                          planGate():工具过滤 → 白名单 → 预览
        │                          先 next(),只有下游放行时才 ask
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
| 失败方向 | 自己从不拒绝;没有审批通道/agent 时让行 |
| 顺序 | 先 `next()`;下游拒绝优先,且跳过弹窗 |
| 预览预算 | `previewChars`(80–4000)限制进入审批文案的内容 |
| 路径匹配 | 后缀感知的 glob;`*` 不跨 `/`,`**` 跨 |
| 范围 | 只有 Host 半区 —— 没有浏览器 bundle、没有 DOM、没有样式漂移 |

## 开发

```bash
pnpm install
pnpm test        # 25 个用例:策略、glob、预览、Config
pnpm typecheck
pnpm build       # lib/index.js(host-only ESM)
pnpm smoke       # 加载产物并驱动监听器:pass / ask / allowlist / disabled / headless
```

平台事实(`exec` 形状、判决形状、`ask` → approval 的路径)与路线图见 [`docs/design.md`](docs/design.md):
真实 diff 预览、`apply_patch` 路径解析、会话级「本次全部放行」。

## 已知限制

- 审批文案是纯文本且宽度受限;在审批卡片开放自定义 slot 之前,没有富 diff 视图。
- `apply_patch` 的入参是补丁而不是 `file_path`,只能整体审批。

## 许可

MIT © 2026 Jiyr0119
