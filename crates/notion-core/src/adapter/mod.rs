pub mod mock;

#[cfg(feature = "rest")]
pub mod rest;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};

use crate::block::{Block, BlockPatch, BlockSeed};
use crate::compile::{Anchor, ParentTarget};
use crate::intent::ParentRef;

pub use mock::MockAdapter;
#[cfg(feature = "rest")]
pub use rest::RestAdapter;

#[derive(Debug, Clone, thiserror::Error, PartialEq)]
pub enum AdapterError {
    #[error("触发限流，{0} 秒后可重试")]
    RateLimited(u64),
    #[error("未找到：{0}")]
    NotFound(String),
    #[error("内容已在别处被修改：{0}")]
    Conflict(String),
    #[error("登录已失效，请重新授权")]
    Unauthorized,
    #[error("接口错误 {status}：{message}")]
    Api { status: u16, message: String },
    #[error("网络错误：{0}")]
    Network(String),
}

impl AdapterError {
    /// 是否值得重试。用于 outbox 的重试策略。
    pub fn is_retryable(&self) -> bool {
        match self {
            AdapterError::RateLimited(_) | AdapterError::Network(_) => true,
            AdapterError::Api { status, .. } => *status == 409 || *status >= 500,
            _ => false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PageMeta {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_edited: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageContent {
    pub page: PageMeta,
    pub blocks: Vec<Block>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SearchHit {
    pub id: String,
    pub title: String,
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub name: String,
    pub workspace: String,
}

/// 适配器只负责"把一次调用发出去并拿回结构化结果"。
///
/// 合并、切分、重试、限流都不在这一层——它们在编译器和同步引擎里。
/// 这样换实现（REST / 本地 mock / 未来的其它后端）不会影响上层逻辑。
#[async_trait]
pub trait NotionAdapter: Send + Sync {
    async fn list_pages(&self) -> Result<Vec<PageMeta>, AdapterError>;

    async fn get_page(&self, page_id: &str) -> Result<PageContent, AdapterError>;

    async fn get_children(&self, block_id: &str) -> Result<Vec<Block>, AdapterError>;

    async fn create_page(
        &self,
        parent: &ParentRef,
        title: &str,
        children: &[BlockSeed],
    ) -> Result<PageMeta, AdapterError>;

    async fn append_children(
        &self,
        parent: &ParentTarget,
        anchor: &Anchor,
        children: &[BlockSeed],
    ) -> Result<Vec<Block>, AdapterError>;

    async fn update_block(&self, id: &str, patch: &BlockPatch) -> Result<Block, AdapterError>;

    async fn delete_block(&self, id: &str) -> Result<(), AdapterError>;

    async fn update_page_title(&self, page: &str, title: &str) -> Result<(), AdapterError>;

    async fn archive_page(&self, page: &str) -> Result<(), AdapterError>;

    async fn search(&self, query: &str) -> Result<Vec<SearchHit>, AdapterError>;

    async fn me(&self) -> Result<User, AdapterError>;
}
