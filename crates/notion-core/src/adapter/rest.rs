//! 真实 Notion API 适配器。
//!
//! ⚠️ 关键限制：`PATCH /v1/blocks/{id}/children` **只能追加到父块的末尾**，
//! 没有位置参数。所以：
//!
//! - [`Anchor::AfterPreviousChunk`] 能如实实现（就是追加）；
//! - [`Anchor::Start`] 和 [`Anchor::After`] 无法直接实现，只能靠重建尾部，
//!   代价是尾部所有块拿到新 ID。
//!
//! 这里选择**显式报错**而不是静默按错误顺序写入。重建尾部的策略属于
//! 同步引擎的决策（见 docs/DESIGN.md §4.3），不该藏在适配器里。

use async_trait::async_trait;
use serde_json::{json, Value};

use super::{AdapterError, NotionAdapter, PageContent, PageMeta, SearchHit, User};
use crate::block::{Block, BlockKind, BlockPatch, BlockSeed};
use crate::compile::{Anchor, ParentTarget};
use crate::intent::ParentRef;
use crate::rich_text::{RichText, Span};

const API: &str = "https://api.notion.com/v1";
const NOTION_VERSION: &str = "2022-06-28";

pub struct RestAdapter {
    http: reqwest::Client,
    token: String,
}

impl RestAdapter {
    pub fn new(token: impl Into<String>) -> Self {
        Self {
            http: reqwest::Client::new(),
            token: token.into(),
        }
    }

    async fn send(&self, req: reqwest::RequestBuilder) -> Result<Value, AdapterError> {
        let resp = req
            .header("Authorization", format!("Bearer {}", self.token))
            .header("Notion-Version", NOTION_VERSION)
            .header("Content-Type", "application/json")
            .send()
            .await
            .map_err(|e| AdapterError::Network(e.to_string()))?;

        let status = resp.status();
        let retry_after = resp
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(1);
        let body: Value = resp.json().await.unwrap_or(Value::Null);

        if status.is_success() {
            return Ok(body);
        }
        let message = body["message"].as_str().unwrap_or("").to_string();
        Err(match status.as_u16() {
            401 => AdapterError::Unauthorized,
            404 => AdapterError::NotFound(message),
            409 => AdapterError::Conflict(message),
            429 => AdapterError::RateLimited(retry_after),
            code => AdapterError::Api { status: code, message },
        })
    }

    async fn all_children(&self, block_id: &str) -> Result<Vec<Value>, AdapterError> {
        let mut out = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let mut url = format!("{}/blocks/{}/children?page_size=100", API, block_id);
            if let Some(c) = &cursor {
                url.push_str(&format!("&start_cursor={}", c));
            }
            let body = self
                .send(self.http.get(url))
                .await
                .map_err(|e| match e {
                    AdapterError::NotFound(m) => AdapterError::NotFound(m),
                    other => other,
                })?;
            if let Some(items) = body["results"].as_array() {
                out.extend(items.iter().cloned());
            }
            if body["has_more"].as_bool().unwrap_or(false) {
                cursor = body["next_cursor"].as_str().map(|s| s.to_string());
                if cursor.is_none() {
                    break;
                }
            } else {
                break;
            }
        }
        Ok(out)
    }
}

fn span_to_json(s: &Span) -> Value {
    let mut text = json!({ "content": s.text });
    if let Some(link) = &s.link {
        text["link"] = json!({ "url": link });
    }
    json!({
        "type": "text",
        "text": text,
        "annotations": {
            "bold": s.bold,
            "italic": s.italic,
            "strikethrough": s.strikethrough,
            "underline": false,
            "code": s.code,
            "color": "default"
        }
    })
}

fn rich_to_json(rt: &RichText) -> Value {
    Value::Array(rt.to_api_items().iter().map(span_to_json).collect())
}

fn block_payload(seed: &BlockSeed) -> Value {
    let type_name = seed.kind.api_type();
    let mut body = json!({ "rich_text": rich_to_json(&seed.text) });
    match &seed.kind {
        BlockKind::ToDo { checked } => body["checked"] = json!(checked),
        BlockKind::Code { language } => {
            body["language"] = json!(language);
            body["caption"] = json!([]);
        }
        BlockKind::Callout { emoji } => {
            body["icon"] = json!({ "type": "emoji", "emoji": emoji });
        }
        BlockKind::Divider | BlockKind::Unknown { .. } => {
            body = json!({});
        }
        _ => {}
    }
    if !seed.children.is_empty() {
        body["children"] = Value::Array(seed.children.iter().map(block_payload).collect());
    }
    let mut obj = json!({ "object": "block", "type": type_name });
    obj[type_name] = body;
    obj
}

fn parse_rich(value: &Value) -> RichText {
    let mut spans = Vec::new();
    for item in value.as_array().cloned().unwrap_or_default() {
        let text = item["plain_text"].as_str().unwrap_or("").to_string();
        if text.is_empty() {
            continue;
        }
        let a = &item["annotations"];
        spans.push(Span {
            text,
            bold: a["bold"].as_bool().unwrap_or(false),
            italic: a["italic"].as_bool().unwrap_or(false),
            strikethrough: a["strikethrough"].as_bool().unwrap_or(false),
            code: a["code"].as_bool().unwrap_or(false),
            link: item["href"].as_str().map(|s| s.to_string()),
        });
    }
    RichText { spans }
}

fn parse_block(value: &Value, page_id: &str) -> Block {
    let ty = value["type"].as_str().unwrap_or("unknown");
    let body = &value[ty];
    let kind = match BlockKind::from_api_type(ty) {
        BlockKind::ToDo { .. } => BlockKind::ToDo {
            checked: body["checked"].as_bool().unwrap_or(false),
        },
        BlockKind::Code { .. } => BlockKind::Code {
            language: body["language"].as_str().unwrap_or("plain text").to_string(),
        },
        BlockKind::Callout { .. } => BlockKind::Callout {
            emoji: body["icon"]["emoji"].as_str().unwrap_or("💡").to_string(),
        },
        other => other,
    };
    Block {
        id: value["id"].as_str().unwrap_or_default().to_string(),
        page_id: page_id.to_string(),
        parent_id: value["parent"]["block_id"]
            .as_str()
            .or_else(|| value["parent"]["page_id"].as_str())
            .map(|s| s.to_string()),
        ord: 0,
        readonly: matches!(kind, BlockKind::Unknown { .. }),
        kind,
        text: parse_rich(&body["rich_text"]),
        children: Vec::new(),
        base_version: value["last_edited_time"].as_str().map(|s| s.to_string()),
    }
}

fn page_title(value: &Value) -> String {
    let Some(props) = value["properties"].as_object() else {
        return String::new();
    };
    for prop in props.values() {
        if prop["type"] == "title" {
            return prop["title"]
                .as_array()
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|i| i["plain_text"].as_str())
                        .collect::<String>()
                })
                .unwrap_or_default();
        }
    }
    String::new()
}

#[async_trait]
impl NotionAdapter for RestAdapter {
    async fn list_pages(&self) -> Result<Vec<PageMeta>, AdapterError> {
        let body = self
            .send(self.http.post(format!("{}/search", API)).json(&json!({
                "filter": { "property": "object", "value": "page" },
                "page_size": 100
            })))
            .await?;
        let mut out = Vec::new();
        for item in body["results"].as_array().cloned().unwrap_or_default() {
            out.push(PageMeta {
                id: item["id"].as_str().unwrap_or_default().to_string(),
                title: page_title(&item),
                icon: item["icon"]["emoji"].as_str().map(|s| s.to_string()),
                last_edited: item["last_edited_time"].as_str().map(|s| s.to_string()),
                parent_id: item["parent"]["page_id"].as_str().map(|s| s.to_string()),
            });
        }
        Ok(out)
    }

    async fn get_page(&self, page_id: &str) -> Result<PageContent, AdapterError> {
        let meta = self
            .send(self.http.get(format!("{}/pages/{}", API, page_id)))
            .await?;
        let raw = self.all_children(page_id).await?;
        Ok(PageContent {
            page: PageMeta {
                id: page_id.to_string(),
                title: page_title(&meta),
                icon: meta["icon"]["emoji"].as_str().map(|s| s.to_string()),
                last_edited: meta["last_edited_time"].as_str().map(|s| s.to_string()),
                parent_id: meta["parent"]["page_id"].as_str().map(|s| s.to_string()),
            },
            blocks: raw.iter().map(|v| parse_block(v, page_id)).collect(),
        })
    }

    async fn get_children(&self, block_id: &str) -> Result<Vec<Block>, AdapterError> {
        let raw = self.all_children(block_id).await?;
        Ok(raw.iter().map(|v| parse_block(v, "")).collect())
    }

    async fn create_page(
        &self,
        parent: &ParentRef,
        title: &str,
        children: &[BlockSeed],
    ) -> Result<PageMeta, AdapterError> {
        let parent_obj = match parent {
            ParentRef::Page(p) => json!({ "page_id": p }),
            ParentRef::Block(b) => json!({ "block_id": b }),
            ParentRef::Workspace => {
                return Err(AdapterError::Api {
                    status: 400,
                    message: "workspace 级页面需要 workspace 授权，当前用 OAuth 用户通道不支持"
                        .into(),
                })
            }
        };
        let body = self
            .send(self.http.post(format!("{}/pages", API)).json(&json!({
                "parent": parent_obj,
                "properties": {
                    "title": { "title": [{ "type": "text", "text": { "content": title } }] }
                },
                "children": Value::Array(children.iter().map(block_payload).collect())
            })))
            .await?;
        Ok(PageMeta {
            id: body["id"].as_str().unwrap_or_default().to_string(),
            title: title.to_string(),
            icon: None,
            last_edited: body["last_edited_time"].as_str().map(|s| s.to_string()),
            parent_id: body["parent"]["page_id"].as_str().map(|s| s.to_string()),
        })
    }

    async fn append_children(
        &self,
        parent: &ParentTarget,
        anchor: &Anchor,
        children: &[BlockSeed],
    ) -> Result<Vec<Block>, AdapterError> {
        let parent_id = match parent {
            ParentTarget::Id(id) => id.clone(),
            ParentTarget::PreviousCreated => {
                return Err(AdapterError::Api {
                    status: 400,
                    message: "PreviousCreated 需要由执行器替换成真实 ID".into(),
                })
            }
        };
        if !matches!(anchor, Anchor::AfterPreviousChunk) {
            return Err(AdapterError::Api {
                status: 501,
                message: "公开 API 只能追加到父块末尾；中间插入需要重建尾部，见 DESIGN.md §4.3"
                    .into(),
            });
        }
        let payload = Value::Array(children.iter().map(block_payload).collect());
        let body = self
            .send(
                self.http
                    .patch(format!("{}/blocks/{}/children", API, parent_id))
                    .json(&json!({ "children": payload })),
            )
            .await?;
        let page_id = body["results"]
            .as_array()
            .and_then(|r| r.first())
            .and_then(|b| b["parent"]["page_id"].as_str())
            .unwrap_or_default()
            .to_string();
        Ok(body["results"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .map(|v| parse_block(v, &page_id))
            .collect())
    }

    async fn update_block(&self, id: &str, patch: &BlockPatch) -> Result<Block, AdapterError> {
        let mut body = serde_json::Map::new();
        if let Some(text) = &patch.text {
            // PATCH /blocks 需要知道块类型才能拼字段名；
            // 这里只发 rich_text 通用的文本类块，调用方保证类型。
            body.insert("rich_text".into(), rich_to_json(text));
        }
        if let Some(checked) = patch.checked {
            body.insert("checked".into(), json!(checked));
        }
        if let Some(lang) = &patch.language {
            body.insert("language".into(), json!(lang));
        }
        if let Some(archived) = patch.archived {
            body.insert("archived".into(), json!(archived));
        }
        let updated = self
            .send(
                self.http
                    .patch(format!("{}/blocks/{}", API, id))
                    .json(&Value::Object(body)),
            )
            .await?;
        Ok(parse_block(&updated, ""))
    }

    async fn delete_block(&self, id: &str) -> Result<(), AdapterError> {
        self.send(self.http.delete(format!("{}/blocks/{}", API, id)))
            .await?;
        Ok(())
    }

    async fn update_page_title(&self, page: &str, title: &str) -> Result<(), AdapterError> {
        self.send(
            self.http
                .patch(format!("{}/pages/{}", API, page))
                .json(&json!({
                    "properties": {
                        "title": { "title": [{ "type": "text", "text": { "content": title } }] }
                    }
                })),
        )
        .await?;
        Ok(())
    }

    async fn archive_page(&self, page: &str) -> Result<(), AdapterError> {
        self.send(
            self.http
                .patch(format!("{}/pages/{}", API, page))
                .json(&json!({ "archived": true })),
        )
        .await?;
        Ok(())
    }

    async fn search(&self, query: &str) -> Result<Vec<SearchHit>, AdapterError> {
        let body = self
            .send(
                self.http
                    .post(format!("{}/search", API))
                    .json(&json!({ "query": query, "page_size": 20 })),
            )
            .await?;
        let mut hits = Vec::new();
        for item in body["results"].as_array().cloned().unwrap_or_default() {
            let object = item["object"].as_str().unwrap_or("page");
            hits.push(SearchHit {
                id: item["id"].as_str().unwrap_or_default().to_string(),
                title: if object == "page" {
                    page_title(&item)
                } else {
                    page_title(&json!({ "properties": item["properties"] }))
                },
                kind: object.to_string(),
            });
        }
        Ok(hits)
    }

    async fn me(&self) -> Result<User, AdapterError> {
        let body = self.send(self.http.get(format!("{}/users/me", API))).await?;
        Ok(User {
            id: body["id"].as_str().unwrap_or_default().to_string(),
            name: body["name"].as_str().unwrap_or("").to_string(),
            workspace: body["bot"]["workspace_name"].as_str().unwrap_or("").to_string(),
        })
    }
}
