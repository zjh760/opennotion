//! notion-core —— 项目的核心：块模型、意图层、编译器与适配器。
//!
//! 设计前提见 `docs/DESIGN.md`。三条硬约束决定了这里的形状：
//!
//! 1. Notion API 平均 3 次/秒，所以操作必须能攒批、能合并；
//! 2. 墨水屏刷新慢，UI 不能"每次都写回"；
//! 3. 移动块在 API 上等于「删除 + 重建」，块 ID 会变。
//!
//! 因此上层不直接调 API，而是产出 [`Intent`]；[`compile`] 把意图压缩、
//! 切分成一组真正的 [`ApiCall`]，由适配器执行。

pub mod adapter;
pub mod block;
pub mod compile;
pub mod intent;
pub mod rich_text;

pub use adapter::{
    AdapterError, MockAdapter, NotionAdapter, PageContent, PageMeta, SearchHit, User,
};
#[cfg(feature = "rest")]
pub use adapter::RestAdapter;
pub use block::{Block, BlockKind, BlockPatch, BlockSeed};
pub use compile::{compile, Anchor, ApiCall, CompileError, ParentTarget, MAX_CHILDREN_PER_REQUEST};
pub use intent::{Intent, ParentRef};
pub use rich_text::{RichText, Span, MAX_TEXT_ITEM};

/// 本地临时 ID 前缀。服务端确认前，新块用它作为身份。
pub const TEMP_ID_PREFIX: &str = "tmp_";

pub fn is_temp_id(id: &str) -> bool {
    id.starts_with(TEMP_ID_PREFIX)
}
