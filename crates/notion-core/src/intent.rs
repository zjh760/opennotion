use serde::{Deserialize, Serialize};

use crate::block::{BlockPatch, BlockSeed};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "id", rename_all = "snake_case")]
pub enum ParentRef {
    Page(String),
    Block(String),
    Workspace,
}

/// 用户或模型"想达成什么"，而不是"发哪个请求"。
///
/// 必须是 `Serialize + Deserialize`：它要落进 SQLite 的 outbox，
/// 跨进程重启存活。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Intent {
    CreatePage {
        parent: ParentRef,
        title: String,
        #[serde(default)]
        children: Vec<BlockSeed>,
    },
    UpdatePageTitle {
        page: String,
        title: String,
    },
    ArchivePage {
        page: String,
    },
    InsertBlocks {
        parent: String,
        /// 插到哪个块之后；None 表示插到最前
        #[serde(default)]
        after: Option<String>,
        blocks: Vec<BlockSeed>,
    },
    UpdateBlock {
        id: String,
        patch: BlockPatch,
    },
    DeleteBlocks {
        ids: Vec<String>,
    },
    /// 移动块。**注意**：API 没有移动端点，编译后等价于删除 + 重建，
    /// 块会拿到新 ID。`blocks` 由调用方带上本地内容。
    MoveBlocks {
        ids: Vec<String>,
        blocks: Vec<BlockSeed>,
        dest: String,
        #[serde(default)]
        after: Option<String>,
    },
}

impl Intent {
    pub fn insert_paragraphs(parent: impl Into<String>, texts: &[&str]) -> Self {
        Intent::InsertBlocks {
            parent: parent.into(),
            after: None,
            blocks: texts
                .iter()
                .map(|t| BlockSeed::paragraph(*t))
                .collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rich_text::RichText;

    #[test]
    fn intent_roundtrips_through_json() {
        let intent = Intent::UpdateBlock {
            id: "abc".into(),
            patch: BlockPatch::with_text(RichText::plain("你好")),
        };
        let json = serde_json::to_string(&intent).unwrap();
        assert!(json.contains("\"op\":\"update_block\""));
        let back: Intent = serde_json::from_str(&json).unwrap();
        assert_eq!(back, intent);
    }

    #[test]
    fn insert_intent_serializes_blocks() {
        let intent = Intent::insert_paragraphs("parent", &["一", "二"]);
        let json = serde_json::to_value(&intent).unwrap();
        assert_eq!(json["blocks"].as_array().unwrap().len(), 2);
        assert!(json["blocks"][0]["local_id"]
            .as_str()
            .unwrap()
            .starts_with(crate::TEMP_ID_PREFIX));
    }
}
