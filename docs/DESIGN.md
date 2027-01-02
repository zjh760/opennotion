# opennotion 设计文档

第三方 Notion 客户端。Rust 核心，三端 UI（Windows / 安卓墨水屏 / ESP32 副屏），可选 AI 模式。

---

## 0. 结论先行

已经定下的四个决定，下面所有设计都由它们推导：

| 决定 | 取值 | 原因 |
|---|---|---|
| 数据通路 | 公开 REST API（`Notion-Version` 固定） | 唯一稳定、合规、有文档的入口 |
| 认证 | OAuth 用户授权 + 薄网关 | 「装完登录完就能用」；Integration Token 方案要求用户逐页授权，体验不可接受 |
| 核心语言 | Rust（单 crate，多端复用） | 墨水屏和 ESP32 对体积/内存敏感；Tauri 本身是 Rust |
| 操作模型 | 意图层（typed intents）→ 编译 → API 调用 | 限流和墨水屏刷新这两个约束都要求「攒批提交」，意图层是唯一能同时满足两者的抽象 |

**不采用**：把 UI 操作翻译成 `ntn` CLI 命令再解析输出。CLI 在内容能力上不超出公开 API，却额外引入进程开销、文本解析和版本脆弱性。

---

## 1. 产品边界

### 1.1 是什么

- Notion 工作区的一个**编辑与阅读前端**
- 一条能接任意模型的 **AI 通道**（自带 Key，不经过 Notion AI 计费）
- 在墨水屏上可用、在弱网下不丢数据的客户端

### 1.2 不是什么

- ❌ Notion 的替代后端。数据、权限、协作、云存储全部仍在 Notion。
- ❌ 实时协作编辑器。API 无 WebSocket，只有轮询，做不到多人实时光标。
- ❌ 完整功能对齐。数据库视图配置、权限管理、部分公式与汇总，API 层就不存在这些能力。
- ❌ 一个能被"移植"到 ESP32 的客户端。ESP32 是独立产品线（见 §8.3）。

### 1.3 能力边界清单

| 能力 | 状态 | 说明 |
|---|---|---|
| 页面/块 增删改查 | ✅ | 主力场景 |
| 数据库查询 filter / sort / 分页 | ✅ | 走 data source query |
| 搜索 | ✅ | `/v1/search` |
| 评论 | ✅ | 只读 + 新建 |
| 文件上传 | ✅ | 两段式 upload |
| 页面树遍历 | ✅ | 递归拉 children |
| 数据库视图（看板/日历/时间线布局） | ❌ | API 不暴露视图配置，只能自绘 |
| 拖拽移动块 | ⚠️ | 见 §4.3，会**改变 block id** |
| 实时协作 | ❌ | 只能轮询 `last_edited_time` |
| 页面权限管理 | ❌ | API 无此端点 |
| 离线多人合并 | ❌ | 无条件写（无 If-Match），只能 LWW |

---

## 2. 三条硬约束

这三条决定了 80% 的架构，任何设计冲突时以它们为准。

### 2.1 限流

- Free / Plus：**180 请求/分钟**（平均 3 次/秒）
- Business / Enterprise：600 请求/分钟
- 数据源查询另有约 3 次/秒的独立限制
- 超限返回 `429` + `Retry-After`（秒）
- 单次读取最多 **1000 个块 / 500 KB**
- 单个 rich text item 最多 **2000 字符**，数组类字段最多 100 项
- 创建子块时 children 数组上限 **100**

→ 结论：**禁止"每次按键同步"**。必须本地落地 + 攒批。

### 2.2 墨水屏

- 无过渡动画、无 hover、无浮层阴影，灰阶实际可用约 4 级
- 整屏刷新有明显的黑闪与数百毫秒延迟，局部刷新会留残影
- 系统刷新策略由设备厂商控制，普通 App 无法精细调度

→ 结论：**UI 必须"少变化"**。一次交互只在必要时重绘，且重绘区域尽量小。

### 2.3 弱网与移动端

- 地铁、电梯、飞行模式是常态
- 安卓进程随时可能被后台杀掉

→ 结论：**本地是唯一真源，服务端是同步目标**。进程被杀不能丢用户输入。

---

## 3. 总体架构

```
┌──────────────────────────────────────────┐
│  UI 层（每端独立）                          │
│  Windows(Tauri+React) / Android(e-ink)    │
└────────────────┬─────────────────────────┘
                 │ Intent (typed, 可序列化)
┌────────────────▼─────────────────────────┐
│  意图层 notion-core                        │
│  · Intent 数据模型与校验                    │
│  · Compiler: Intent → API 调用序列          │
│  · 幂等键 / 撤销栈                          │
└────────────────┬─────────────────────────┘
                 │
┌────────────────▼─────────────────────────┐
│  存储与同步 notion-store                    │
│  · SQLite 块缓存（本地真源）                 │
│  · outbox 队列 + 状态机                     │
│  · 令牌桶限流 + 退避重试                     │
│  · 临时 ID ↔ 真实 ID 映射                   │
└────────────────┬─────────────────────────┘
                 │
┌────────────────▼─────────────────────────┐
│  适配器 notion-core::adapter（trait）       │
│  RestAdapter（生产）/ MockAdapter（测试）    │
└────────────────┬─────────────────────────┘
                 │ HTTPS
┌────────────────▼─────────────────────────┐
│  网关 services/gateway                      │
│  · OAuth 回调与 token 刷新                  │
│  · 可选的请求中转（多设备共享限流）            │
│  · ESP32 页面渲染接口                       │
└────────────────┬─────────────────────────┘
                 │
            Notion Cloud
```

**AI 层挂在意图层上，不挂在 UI 上。** 模型产出的是 `Intent`，不是 HTML 也不是 API 调用。这样每次 AI 改动都可预览、可撤销、可批量、可审计。

---

## 4. 意图层

### 4.1 为什么不是 CLI 翻译

| | CLI 翻译 | 意图层 |
|---|---|---|
| 每次操作开销 | fork 一个 Node 进程，百毫秒级 | 函数调用，微秒级 |
| 输出结构 | 给人读的文本，需要正则解析 | 强类型结构体 |
| 能力覆盖 | CLI 命令集的子集 | 完整 API |
| 批量能力 | 一次一条 | 可合并、可重排、可压缩 |
| 离线 | 需要 CLI 在本地可用 | 纯本地队列 |

CLI 的正确用途只有两个：`ntn login` 拿 OAuth 态（开发期方便），以及部署 Workers（与本项目无关）。

### 4.2 数据模型

```rust
// crates/notion-core/src/intent.rs

pub type BlockId = String;
pub type PageId = String;
pub type DataSourceId = String;

/// 意图 = 用户/模型想达成的效果，不是一次 HTTP 请求。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum Intent {
    // ---- 页面 ----
    CreatePage {
        parent: ParentRef,
        title: String,
        children: Vec<BlockSeed>,
    },
    UpdatePageTitle { page: PageId, title: String },
    ArchivePage { page: PageId },

    // ---- 块 ----
    InsertBlocks {
        parent: BlockId,
        after: Option<BlockId>, // None = 插到最前
        blocks: Vec<BlockSeed>,
    },
    UpdateBlock { id: BlockId, patch: BlockPatch },
    DeleteBlocks { ids: Vec<BlockId> },
    MoveBlocks { ids: Vec<BlockId>, dest: BlockId, after: Option<BlockId> },

    // ---- 数据库 ----
    CreateRow { data_source: DataSourceId, props: PropertyValues },
    UpdateRow { page: PageId, props: PropertyValues },
    QueryDataSource {
        data_source: DataSourceId,
        filter: Option<Filter>,
        sorts: Vec<Sort>,
        page_size: u32,
    },
}

/// 块的"草稿"形态，允许本地临时 ID 作为 parent 引用。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BlockSeed {
    pub local_id: String,      // "tmp_<uuid>"
    pub kind: BlockKind,
    pub text: RichText,
    pub color: Option<String>,
    pub children: Vec<BlockSeed>,
}
```

`Intent` 必须是 `Serialize + Deserialize` 的，因为它要落进 SQLite 的 outbox，跨进程重启存活。

### 4.3 编译与执行语义

意图层和 API 之间有一个 **Compiler**，负责把"用户想要的效果"翻译成"API 允许的操作序列"。这一层才是整个项目的价值所在。

| 意图 | 编译结果 | 注意 |
|---|---|---|
| `InsertBlocks` | `PATCH /v1/blocks/{parent}/children` | children ≤ 100，超出自动切分多请求 |
| `UpdateBlock` | `PATCH /v1/blocks/{id}` | 同一块的多次 patch 合并成一次 |
| `DeleteBlocks` | 逐个 `DELETE`（即 `archived: true`） | 无批量删除，100 块 = 100 请求，需排队 |
| `MoveBlocks` | `DELETE` 原块 + `POST` 新位置 | **新块获得新 ID**，必须回写映射表 |
| `UpdateBlock` 改 parent | 同上 | 移动 = 删除重建 |
| 长文本 | 拆成多个 rich text item | 单项 ≤ 2000 字符 |
| 富文本链接/公式混排 | 按 span 拆分 | 见 §4.5 |

**关键设计：编译器把 N 个意图压缩成更少的请求。** 举例：用户在 3 秒内改了同一个块 11 次，outbox 里应该是 1 条 `UpdateBlock`，不是 11 条。合并发生在入队时，不是出队时——因为入队时才知道"最新的值"。

### 4.4 幂等与撤销

- 每个 `Intent` 带 `intent_id: Uuid`，落库即持久化。网络超时后重试同一 `intent_id`，编译器会先查本地是否已经成功过（靠 outbox 状态），避免重复创建。
- 撤销栈只保留**本地未提交**的意图；已提交的撤销走"反向意图"（比如 `InsertBlocks` 的反向是 `DeleteBlocks` 那几个返回的 id）。
- 不做"服务端撤销"，因为 API 没有事务。

### 4.5 块类型的降级策略

Notion 的块类型远多于 API 稳定支持的范围。遇到不认识的块：

1. **绝不丢弃**——否则用户数据会在我们的客户端里"消失"
2. 缓存里原样存 `raw_json`
3. UI 渲染成只读占位卡片：`[未支持的块：<type>]`，点开显示原始内容
4. 该块标记为 `readonly`，编辑操作被编译器拒绝

这条规则要写进测试用例，是数据安全底线。

---

## 5. 适配器契约

```rust
// crates/notion-core/src/adapter.rs

#[async_trait]
pub trait NotionAdapter: Send + Sync {
    async fn get_block(&self, id: &str) -> Result<BlockDto>;
    async fn get_children(&self, id: &str, cursor: Option<&str>) -> Result<Page<BlockDto>>;
    async fn append_children(&self, parent: &str, children: &[BlockDto]) -> Result<Vec<BlockDto>>;
    async fn update_block(&self, id: &str, patch: &BlockPatch) -> Result<BlockDto>;
    async fn delete_block(&self, id: &str) -> Result<()>;
    async fn query_data_source(&self, id: &str, q: &Query) -> Result<Page<RowDto>>;
    async fn search(&self, q: &str) -> Result<Vec<SearchHit>>;
    async fn get_me(&self) -> Result<UserDto>;
}
```

只有两个实现：

- `RestAdapter` — 生产
- `MockAdapter` — 基于本地 JSON fixture，**所有单测和 UI 开发都用它**

`MockAdapter` 必须先于 `RestAdapter` 写完。它让 UI 开发不依赖网络和 token，也让编译器逻辑可以脱离真实服务验证。

> 明确不做的抽象：不预先为 MCP 写第三个实现。MCP 是给模型读的文本接口，语义和读写接口不匹配，硬套会污染 trait。AI 需要检索时单独走一条通道（§9.2）。

---

## 6. 存储与同步

### 6.1 SQLite schema

```sql
-- 块缓存：本地真源
CREATE TABLE block (
  id            TEXT PRIMARY KEY,   -- 真实 id 或 tmp_xxx
  page_id       TEXT NOT NULL,
  parent_id     TEXT,
  ord           INTEGER NOT NULL,   -- 同级排序
  type          TEXT NOT NULL,
  text_json     TEXT,               -- 归一化后的 rich text
  raw_json      TEXT,               -- 原始响应，未知块靠它保命
  readonly      INTEGER DEFAULT 0,
  dirty         INTEGER DEFAULT 0,  -- 1 = 已修改待提交
  base_version  TEXT,               -- 读到的 last_edited_time
  deleted       INTEGER DEFAULT 0
);
CREATE INDEX idx_block_page ON block(page_id, parent_id, ord);

-- 待提交意图队列
CREATE TABLE outbox (
  seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  intent_id     TEXT NOT NULL UNIQUE,
  payload       TEXT NOT NULL,      -- Intent 的 JSON
  status        TEXT NOT NULL,      -- pending|inflight|done|failed|blocked
  attempts      INTEGER DEFAULT 0,
  next_retry_at INTEGER DEFAULT 0,
  last_error    TEXT,
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_outbox_ready ON outbox(status, next_retry_at);

-- 临时 ID → 真实 ID
CREATE TABLE id_map (
  local_id  TEXT PRIMARY KEY,
  real_id   TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- 页面元信息
CREATE TABLE page_meta (
  id            TEXT PRIMARY KEY,
  title         TEXT,
  last_edited   TEXT,
  last_synced   INTEGER,
  icon          TEXT
);
```

### 6.2 outbox 状态机

```
pending ──► inflight ──► done
   ▲            │
   │            ├── 429/5xx ──► pending（设 next_retry_at）
   │            ├── 4xx 逻辑错 ──► failed（不重试，给用户看）
   │            └── 网络中断 ──► pending
   └── 用户点「重试」
blocked：依赖的临时 ID 还没落地，等前序意图完成
```

**进程被杀不丢数据的保证**：所有写操作第一步是写 SQLite（含 `deleted=0` 的本地状态），第二步才是入 outbox。UI 的每次编辑都同步落盘，不依赖内存。

### 6.3 限流与退避

```rust
// 令牌桶：3 req/s 匀速，允许 10 的突发
struct Limiter { tokens: f64, capacity: f64, rate: f64, last: Instant }
```

- 出队前先取令牌，取不到就 sleep 到下一个可用时刻
- 收到 `429`：读 `Retry-After`，把 `next_retry_at = now + retry_after * 1000`
- 收到 `409 conflict_error`：重新拉取该块，标记冲突（§6.5）
- 重试指数退避：`min(2^attempts * 200ms, 30s)` + 随机抖动
- 连续失败 5 次 → `failed`，UI 顶部挂一条"3 项修改未能同步"

### 6.4 临时 ID

新建块在服务端确认前必须能被继续编辑，所以要临时 ID：

1. `CreatePage` / `InsertBlocks` 入队时，`BlockSeed.local_id = "tmp_<uuid>"`
2. 本地缓存直接插入这些 `tmp_` 行，UI 立刻可见可编辑
3. 请求成功后，响应按**索引顺序**返回真实 block id
4. 在一个事务里：写 `id_map`、把 `block.id` 从 `tmp_x` 改成真实 id、把所有引用 `tmp_x` 的 outbox payload 重写

第 4 步是事务性的，中途崩溃会留下 `id_map` 但没有重写引用——所以启动时要跑一次 **repair 扫描**：查 `id_map` 里所有 `local_id`，检查是否还有 block/outbox 引用，有就修。

### 6.5 冲突

Notion API **没有条件写**（没有 `If-Match` / ETag），所以做不到真正的乐观锁。策略：

- 提交 `UpdateBlock` 前，如果本地 `last_synced` 距今超过阈值（比如 60s），先 `GET` 一次该块拿最新 `last_edited_time`
- 和本地 `base_version` 对比：
  - 相同 → 直接写
  - 不同 → **不直接覆盖**，把服务端内容和本地内容都存下，生成一条冲突记录
- 冲突在 UI 上呈现为并排 diff（经典模式）或一张"这条 AI 改动被覆盖了"的卡片（AI 模式），让用户选

不做全自动合并。在只有 LWW 的通道上做自动合并，会造成静默数据丢失。

### 6.6 读路径

`GET /v1/blocks/{id}/children` 单次最多 1000 块、500KB，需要：

- 分页（`next_cursor`）
- 递归拉子块，但**深度优先 + 懒加载**：只展开用户实际打开的层级，不要一次性爬完整棵树
- 结果写缓存，`last_synced` 打时间戳
- 再次打开页面时：先渲染缓存（秒开），后台拉一次 diff

---

## 7. 认证与网关

### 7.1 OAuth 流程

```
App               网关(/auth/start)        notion.com          App
 │  点登录 ─────────►│                        │                  │
 │                  │ 302 + state + PKCE ───►│                  │
 │                  │                        │ 用户点「允许」      │
 │                  │◄──── /auth/callback ───┘                  │
 │                  │ 用 code 换 access_token + refresh_token     │
 │◄── 302 opennotion://auth?handoff=xxx ────────────────────────►│
 │  用 handoff 换回 token，存系统钥匙串                            │
```

要点：

- `client_secret` **只存在于网关**，客户端包里永远没有
- 用 PKCE，`state` 防 CSRF
- token 存平台钥匙串：Windows Credential Manager / Android Keystore
- access_token 有效期按响应里的 `expires_in` 处理后，用 refresh_token 静默续期
- 安卓端没装浏览器时，用系统 Custom Tabs 兜底

### 7.2 网关的职责边界

只做三件事，不做业务：

1. OAuth 回调与 token 换发
2. （可选）多设备共享限流的请求中转
3. ESP32 的页面渲染接口（§8.3）

**不做**：不落库用户页面内容，不代理全部 API 请求（否则你变成数据控制者，合规责任和成本都上一个量级）。

---

## 8. 三端 UI

### 8.1 Windows 桌面（Tauri 2 + React）

- 经典模式：块编辑器（TipTap 或自研 contenteditable）
- 命令面板 `Ctrl+K`：所有意图都能从这里发起，也是 AI 的入口
- 侧栏：页面树，懒加载
- 窗口标题显示同步状态点：绿（已同步）/ 黄（有 N 项待提交）/ 红（失败）

### 8.2 安卓墨水屏

这不是"把桌面 UI 缩小"，是另一套设计语言。

**渲染约定**

- 1-bit 优先：只有 `--ink` 和 `--paper` 两个颜色，灰用 dither 而不是 alpha
- 零动画。状态切换用瞬时替换，不用 transition
- `border-radius: 0`，无阴影，无毛玻璃
- 一次交互最多触发一次重绘；同帧内的 DOM 变更合并后再提交
- 分页阅读，不用长列表滚动（墨水屏滚动残影最严重）
- 输入用「行内编辑 + 显式提交」，不做 live-sync 逐字落盘

**模式**

- 默认进 **AI 模式**（对话式，天然低刷新、纯文本，最适合墨水屏）
- 经典模式作为可选，功能裁剪：只保留阅读 + 轻编辑

**API 使用**

- 如果设备厂商提供刷新控制 SDK，接一层 `EinkRefresh` 抽象；没有就只做到"减少重绘"
- 后台同步用 WorkManager，遵守系统电量策略

### 8.3 ESP32 副屏（独立产品线）

ESP32 不具备运行客户端的条件。它的定位是**只读电子价签式副屏**：

```
ESP32 ──HTTP GET──► 网关 /render/{page_id}.png?w=800&h=480&bit=1
                   网关用 notion-core 拉数据 → 渲染 1-bit 位图 → 缓存 60s
ESP32 收到位图 → 按 8 个扇区做局部刷新
```

- ESP32 侧只有：Wi-Fi 连接、HTTP 拉取、位图解码、EPD 刷新、Deep Sleep
- 全部复杂度在网关
- 离线时显示最后一张缓存的图 + 一个"数据截至 X 分钟前"的角标

**边界**：ESP32 分支不实现编辑，不实现登录。它是另一个产品。

---

## 9. AI 层

### 9.1 两种模式共享一个底座

| | 经典模式 | AI 模式 |
|---|---|---|
| 主界面 | 块编辑器 | 对话流 |
| AI 的角色 | 选中文本后的侧边命令 | 主交互方式 |
| 产出物 | `Intent` | `Intent` |
| 确认方式 | 直接落盘 | 生成 diff 卡片，用户点「应用」 |

两种模式的写入路径**完全一致**：模型输出 → `Vec<Intent>` → schema 校验 → 用户确认（可选）→ outbox。

### 9.2 模型的工具接口

不要给模型开放原始 API，开放的是意图 schema：

```json
{
  "name": "insert_blocks",
  "description": "在指定块之后插入内容块",
  "parameters": {
    "parent": "block_id",
    "after": "block_id | null",
    "blocks": [{ "kind": "paragraph|heading_1|...", "text": "string" }]
  }
}
```

好处：模型幻觉会被 schema 直接挡掉；同一个 schema 可以同时给 OpenAI / Anthropic / 本地模型用。

**检索通道**：读路径走 `POST /v1/search`，或用 Notion 官方托管 MCP（`mcp.notion.com/mcp`，免费，Free 计划可用）做语义检索。MCP 只用来**读**，写仍然走意图层。

### 9.3 上下文预算

- 单次对话只带：当前页面标题 + 选中块 + 前后各 3 个块
- 更大的范围靠 `search` 工具按需拉取，不要把所有内容塞进 prompt
- 块内容超过预算时截断并在 UI 上标注"上下文已裁剪"

### 9.4 安全

- API Key 存本地钥匙串，永不上传
- 模型请求默认直连用户配置的 endpoint；经过网关必须是显式开启的选项
- 每次 AI 写入都记一条本地审计日志（时间、模型、intent、是否被用户撤销）

---

## 10. 里程碑

按依赖顺序，不按时间。

### M0 · 骨架与契约

- workspace 建好：`notion-core` / `notion-store` / `notion-auth`
- `Intent` 与 `NotionAdapter` 落地
- `MockAdapter` + fixture
- Compiler 单测：意图合并、超 100 块切分、rich text 2000 字符拆分、移动=删除重建

**验收**：`cargo test` 全绿，能对着 fixture 跑完一整轮意图编译。

### M1 · 只读回放

- `RestAdapter` 打通真 API
- 拉页面 → 递归 children → 写 SQLite → 命令行打印树
- 令牌桶限流生效，压测时不触发 429

**验收**：`notion-cli tree <page_id>` 能稳定打印一个 500 块以上的页面，全程无 429、无重复请求。

### M2 · 写入闭环

- outbox + 状态机 + 重试
- 临时 ID 映射 + 崩溃修复扫描
- 冲突检测与冲突记录
- 进程杀掉的恢复测试

**验收**：连续编辑 200 次（含新建、删除、移动），强制杀进程 3 次，重开后服务端状态与本地一致，零重复块、零丢失块。

### M3 · Windows 客户端

- Tauri 2 + 块编辑器 + 页面树 + 命令面板
- 同步状态指示

**验收**：双击安装 → OAuth 登录 → 30 秒内看到自己的工作区并打开一个页面。

### M4 · 安卓墨水屏

- 同一套核心，e-ink UI 皮肤
- AI 模式作为默认入口
- WorkManager 后台同步

**验收**：在真墨水屏设备上，翻页无残影堆积，飞行模式下可读缓存内容，恢复网络后队列自动清空。

### M5 · AI 模式

- 意图 schema 工具集
- diff 卡片 + 应用/撤销
- 本地审计日志

**验收**：选中一段话 → "改短一点" → 看到 diff 卡片 → 点应用 → 服务端生效 → 点撤销能还原。

### M6 · ESP32 副屏

- 网关渲染接口
- 固件：拉图 + 局部刷新 + 深睡

**验收**：ESP32 断电重连后自动拉到最新页面快照。

---

## 11. 风险清单

| 风险 | 影响 | 应对 |
|---|---|---|
| 无条件下写导致冲突 | 静默覆盖用户内容 | §6.5：只 LWW + 显式冲突记录，不做自动合并 |
| 块类型覆盖不全 | 用户看到的页面缺内容 | §4.5：未知块原样保留 + 只读占位，绝不丢弃 |
| 移动块会换 ID | 本地引用失效、AI 记忆错位 | 移动后必须回写 `id_map` 并刷新所有引用 |
| 429 触发率过高 | 编辑体感差 | §6.3：意图合并 + 令牌桶 + 退避 |
| 墨水屏 WebView 性能 | 卡顿、残影 | 1-bit 优先、零动画、分页、合并重绘 |
| OAuth 网关成本 | 持续运维负担 | 只做回调不做数据中转，单实例可承载 |
| 商标风险 | 无法公开分发 | 产品名与 logo 不得含 "Notion"；`opennotion` 仅作仓库名，对外另起名 |
| ToS 风险 | 账号被封 | 只用公开 API + OAuth；不抓 web 私有 API、不模拟 cookie |

---

## 12. 目录规划

```
opennotion/
├── Cargo.toml                 # workspace
├── crates/
│   ├── notion-core/           # Intent / Compiler / Adapter trait / DTO
│   │   ├── src/intent.rs
│   │   ├── src/compile.rs
│   │   └── src/adapter/{mod.rs,rest.rs,mock.rs}
│   ├── notion-store/          # SQLite 缓存 + outbox + 同步引擎
│   ├── notion-auth/           # OAuth PKCE + 钥匙串
│   └── notion-cli/            # 调试命令行（不是产品）
├── apps/
│   ├── desktop/               # Tauri 2 + React
│   └── android/               # Tauri 2 mobile + e-ink 皮肤
├── services/
│   └── gateway/               # OAuth 回调 + ESP32 渲染
├── firmware/
│   └── epaper/                # ESP32 固件
├── fixtures/                  # MockAdapter 的页面数据
└── docs/
```

---

## 13. 尚未决定

1. **块编辑器**：TipTap 改造成块模型，还是自研 `contenteditable` + 块状态机。前者快，后者可控。
2. **多设备共享限流**：同一用户 Windows + 安卓同时开，是两个连接各 3 req/s，还是合并成一个网关连接。
3. **AI 默认模型**：默认走哪家，是否内置一个免费额度。
4. **产品名**：对外名称与商标（见 §11）。
5. **安卓是否用 Tauri 2 mobile**：需要在真机上验证 WebView 在墨水屏的滚动/重绘表现，备选是原生 Compose。
