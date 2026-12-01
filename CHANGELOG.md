# Changelog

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
