use serde::{Deserialize, Serialize};

/// 单个 rich text item 的字符上限。超过必须切成多项，
/// 否则 API 直接返回 400 validation_error。
pub const MAX_TEXT_ITEM: usize = 2000;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RichText {
    #[serde(default)]
    pub spans: Vec<Span>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Span {
    pub text: String,
    #[serde(default, skip_serializing_if = "is_false")]
    pub bold: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub italic: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub strikethrough: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub code: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
}

fn is_false(v: &bool) -> bool {
    !*v
}

impl Span {
    pub fn plain(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            ..Default::default()
        }
    }
}

impl RichText {
    pub fn plain(text: impl Into<String>) -> Self {
        let text = text.into();
        if text.is_empty() {
            return Self::empty();
        }
        Self {
            spans: vec![Span::plain(text)],
        }
    }

    pub fn empty() -> Self {
        Self { spans: Vec::new() }
    }

    pub fn is_empty(&self) -> bool {
        self.spans.iter().all(|s| s.text.is_empty())
    }

    pub fn char_len(&self) -> usize {
        self.spans.iter().map(|s| s.text.chars().count()).sum()
    }

    pub fn to_plain(&self) -> String {
        self.spans.iter().map(|s| s.text.as_str()).collect()
    }

    /// 切成 API 能接受的片段：每个 span 的文本不超过 [`MAX_TEXT_ITEM`] 字符。
    /// 按 `char` 边界切，避免把多字节字符劈开。
    pub fn to_api_items(&self) -> Vec<Span> {
        let mut out = Vec::new();
        for span in &self.spans {
            if span.text.chars().count() <= MAX_TEXT_ITEM {
                out.push(span.clone());
                continue;
            }
            let chars: Vec<char> = span.text.chars().collect();
            for chunk in chars.chunks(MAX_TEXT_ITEM) {
                let mut piece = span.clone();
                piece.text = chunk.iter().collect();
                out.push(piece);
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_richtext_has_no_spans() {
        assert!(RichText::plain("").is_empty());
        assert_eq!(RichText::plain("").spans.len(), 0);
    }

    #[test]
    fn splits_at_character_boundary() {
        let text = "汉".repeat(MAX_TEXT_ITEM + 500);
        let rt = RichText::plain(text);
        let items = rt.to_api_items();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].text.chars().count(), MAX_TEXT_ITEM);
        assert_eq!(items[1].text.chars().count(), 500);
        // 拼接后内容不丢
        assert_eq!(
            items.iter().map(|s| s.text.as_str()).collect::<String>(),
            rt.to_plain()
        );
    }

    #[test]
    fn keeps_style_when_splitting() {
        let mut span = Span::plain("a".repeat(MAX_TEXT_ITEM + 1));
        span.bold = true;
        span.link = Some("https://example.com".into());
        let items = RichText { spans: vec![span] }.to_api_items();
        assert_eq!(items.len(), 2);
        assert!(items.iter().all(|s| s.bold));
        assert!(items.iter().all(|s| s.link.is_some()));
    }
}
