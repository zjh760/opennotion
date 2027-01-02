# opennotion

第三方 Notion 客户端。Rust 核心 + 多端 UI，数据仍留在 Notion 云端。

设计文档见 [docs/DESIGN.md](docs/DESIGN.md)。

## 现在有什么

**`crates/notion-core`** —— 与平台无关的核心，24 个单测覆盖：

- 块模型（含未知块降级，不丢数据）
- 意图层 `Intent`：用户/模型"想达成什么"，而不是"发哪个请求"
- 编译器：同一块的 11 次编辑压成 1 次 PATCH、超过 100 个块自动切批、
  长文本按 2000 字符切片、`MoveBlocks` 展开成删除+重建
- `NotionAdapter` trait + `MockAdapter`（基于 `fixtures/demo.json`）
- `RestAdapter`（feature `rest`），直连公开 REST API

**`apps/desktop`** —— PC 端。Tauri 2 + React 19。

- 经典模式：块编辑器（标题/列表/待办/引用/代码/标注/分割线）、页面树、命令面板
- AI 模式：对话式主界面
- AI 提案：产出意图 → 预览 diff → 你确认 → 写入

## 跑起来

```bash
# 纯前端（浏览器里用 mock 桥，不需要 Rust）
cd apps/desktop && pnpm install && pnpm dev
# http://127.0.0.1:5180

# 桌面壳（需要 webkit2gtk-4.1 等系统依赖，Linux 上先装 libwebkit2gtk-4.1-dev）
cd apps/desktop && pnpm tauri dev

# 核心测试
cargo test --all-features
```

## 桥的两层

UI 只认 `Bridge` 接口，有两个实现：

| 实现 | 何时启用 | 数据在哪 |
|---|---|---|
| `MockBridge` | 浏览器打开 | localStorage，镜像 `MockAdapter` 行为 |
| `TauriBridge` | 检测到 `__TAURI_INTERNALS__` | 经 `invoke` 进入 Rust 的 `MockAdapter` |

这样 UI 能在没有桌面壳的环境下开发，且切换不影响组件代码。

## 已完成 / 未完成

- [x] 块模型、意图层、编译器、适配器契约
- [x] PC 端编辑器与 AI 提案流
- [x] Tauri 宿主与命令
- [ ] outbox + 限流 + 退避重试（现为直接执行）
- [ ] OAuth 与网关
- [ ] `RestAdapter` 的真机联调（代码在，但没有 token 没跑过）
- [ ] 富文本区间编辑（现在整块纯文本编辑）
- [ ] 安卓墨水屏皮肤

## 几个绕不过去的限制

1. **公开 API 只能把块追加到父块末尾**，没有位置参数。所以「在中间插入」
   需要重建尾部，代价是尾部块全部换 ID。`RestAdapter` 对这类锚点直接报错，
   而不是悄悄写错顺序。
2. **不能改块类型**。`# ` 这类快捷输入的实现是「插入新块 + 删掉旧块」，
   块 ID 会变。
3. **没有条件写**（无 `If-Match`），冲突只能 LWW + 显式提示。
4. **AI 目前是本地规则引擎**，只认「改短 / 扩写 / 删除」三条。链路是真的，
   模型是假的。接真模型时替换 `apps/desktop/src/lib/ai.ts`，返回结构不变。

对外产品名不要含 "Notion"。`opennotion` 仅作仓库名。
