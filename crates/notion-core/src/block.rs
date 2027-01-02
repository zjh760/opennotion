use serde::{Deserialize, Serialize};

use crate::rich_text::RichText;
use crate::TEMP_ID_PREFIX;

/// 块类型。只覆盖 UI 真正会渲染的种类；
/// 其余一律落到 [`BlockKind::Unknown`]，**不允许丢弃**。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BlockKind {
    Paragraph,
    #[serde(rename = "heading_1")]
    Heading1,
    #[serde(rename = "heading_2")]
    Heading2,
    #[serde(rename = "heading_3")]
    Heading3,
    BulletedListItem,
    NumberedListItem,
    ToDo { checked: bool },
    Quote,
    Code { language: String },
    Callout { emoji: String },
    Divider,
    /// 我们还不支持的块。`raw_type` 保留服务端原值，UI 渲染成只读占位。
    Unknown { raw_type: String },
}

impl BlockKind {
    pub fn is_editable(&self) -> bool {
        !matches!(self, BlockKind::Divider | BlockKind::Unknown { .. })
    }

    /// 从 Notion 返回的 type 字符串构造。未知类型不报错，降级处理。
    pub fn from_api_type(ty: &str) -> Self {
        match ty {
            "paragraph" => BlockKind::Paragraph,
            "heading_1" => BlockKind::Heading1,
            "heading_2" => BlockKind::Heading2,
            "heading_3" => BlockKind::Heading3,
            "bulleted_list_item" => BlockKind::BulletedListItem,
            "numbered_list_item" => BlockKind::NumberedListItem,
            "to_do" => BlockKind::ToDo { checked: false },
            "quote" => BlockKind::Quote,
            "code" => BlockKind::Code {
                language: "plain text".into(),
            },
            "callout" => BlockKind::Callout { emoji: "💡".into() },
            "divider" => BlockKind::Divider,
            other => BlockKind::Unknown {
                raw_type: other.to_string(),
            },
        }
    }

    pub fn api_type(&self) -> &str {
        match self {
            BlockKind::Paragraph => "paragraph",
            BlockKind::Heading1 => "heading_1",
            BlockKind::Heading2 => "heading_2",
            BlockKind::Heading3 => "heading_3",
            BlockKind::BulletedListItem => "bulleted_list_item",
            BlockKind::NumberedListItem => "numbered_list_item",
            BlockKind::ToDo { .. } => "to_do",
            BlockKind::Quote => "quote",
            BlockKind::Code { .. } => "code",
            BlockKind::Callout { .. } => "callout",
            BlockKind::Divider => "divider",
            BlockKind::Unknown { raw_type } => raw_type,
        }
    }
}

/// 已存在于服务端（或本地缓存）的块。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Block {
    pub id: String,
    #[serde(default)]
    pub page_id: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    /// 同级顺序
    #[serde(default)]
    pub ord: i32,
    pub kind: BlockKind,
    #[serde(default)]
    pub text: RichText,
    #[serde(default)]
    pub children: Vec<Block>,
    /// 未知块等不可编辑的块置 true，写入意图会被拒绝
    #[serde(default)]
    pub readonly: bool,
    /// 读到该块时的 `last_edited_time`，用于冲突检测
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_version: Option<String>,
}

impl Block {
    pub fn plain(id: impl Into<String>, text: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            page_id: String::new(),
            parent_id: None,
            ord: 0,
            kind: BlockKind::Paragraph,
            text: RichText::plain(text),
            children: Vec::new(),
            readonly: false,
            base_version: None,
        }
    }
}

/// 待创建的块。`local_id` 在服务端确认前充当身份。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BlockSeed {
    pub local_id: String,
    pub kind: BlockKind,
    pub text: RichText,
    #[serde(default)]
    pub children: Vec<BlockSeed>,
}

impl BlockSeed {
    pub fn new(kind: BlockKind, text: impl Into<String>) -> Self {
        Self {
            local_id: format!("{}{}", TEMP_ID_PREFIX, uuid::Uuid::new_v4()),
            kind,
            text: RichText::plain(text),
            children: Vec::new(),
        }
    }

    pub fn paragraph(text: impl Into<String>) -> Self {
        Self::new(BlockKind::Paragraph, text)
    }
}

/// 对已有块的部分更新。空 patch 不下发。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct BlockPatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<RichText>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archived: Option<bool>,
}

impl BlockPatch {
    pub fn with_text(text: RichText) -> Self {
        Self {
            text: Some(text),
            ..Default::default()
        }
    }

    pub fn is_empty(&self) -> bool {
        self.text.is_none()
            && self.checked.is_none()
            && self.language.is_none()
            && self.archived.is_none()
    }

    /// 合并两次修改，`newer` 优先。编译器靠它把"同一个块被改了 11 次"
    /// 压成一次 PATCH。
    pub fn merged_with(&self, newer: &BlockPatch) -> BlockPatch {
        BlockPatch {
            text: newer.text.clone().or_else(|| self.text.clone()),
            checked: newer.checked.or(self.checked),
            language: newer.language.clone().or_else(|| self.language.clone()),
            archived: newer.archived.or(self.archived),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_block_type_is_preserved_not_dropped() {
        let kind = BlockKind::from_api_type("synced_block");
        match kind {
            BlockKind::Unknown { raw_type } => assert_eq!(raw_type, "synced_block"),
            other => panic!("应当降级为 Unknown，实际 {:?}", other),
        }
    }

    #[test]
    fn empty_patch_is_empty() {
        assert!(BlockPatch::default().is_empty());
        assert!(!BlockPatch::with_text(RichText::plain("x")).is_empty());
    }

    #[test]
    fn merge_prefers_newer() {
        let a = BlockPatch {
            text: Some(RichText::plain("第一版")),
            checked: Some(false),
            ..Default::default()
        };
        let b = BlockPatch {
            text: Some(RichText::plain("第二版")),
            ..Default::default()
        };
        let merged = a.merged_with(&b);
        assert_eq!(merged.text.unwrap().to_plain(), "第二版");
        // b 没设置的字段保留 a 的值
        assert_eq!(merged.checked, Some(false));
    }
}
