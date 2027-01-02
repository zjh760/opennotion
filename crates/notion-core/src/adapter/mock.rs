//! 内存适配器。所有单测和 UI 开发都用它，不需要 token、不需要网络。
//!
//! 它不模拟限流和延迟——那些属于同步引擎的职责，不该在这里假装。

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

use async_trait::async_trait;
use serde::Deserialize;

use super::{AdapterError, NotionAdapter, PageContent, PageMeta, SearchHit, User};
use crate::block::{Block, BlockKind, BlockPatch, BlockSeed};
use crate::compile::{Anchor, ParentTarget};
use crate::intent::ParentRef;

#[derive(Deserialize)]
struct Fixture {
    pages: Vec<FixturePage>,
}

#[derive(Deserialize)]
struct FixturePage {
    meta: PageMeta,
    blocks: Vec<Block>,
}

pub struct MockAdapter {
    pages: Mutex<Vec<PageMeta>>,
    /// page_id -> 该页面的块，按文档顺序平铺存放。
    /// 树结构在读取时按 parent_id 重建，避免维护嵌套的可变结构。
    blocks: Mutex<HashMap<String, Vec<Block>>>,
    seq: AtomicUsize,
    calls: AtomicUsize,
}

impl MockAdapter {
    pub fn empty() -> Self {
        Self {
            pages: Mutex::new(Vec::new()),
            blocks: Mutex::new(HashMap::new()),
            seq: AtomicUsize::new(0),
            calls: AtomicUsize::new(0),
        }
    }

    /// 内置演示工作区，数据来自仓库根目录的 fixtures/demo.json。
    pub fn demo() -> Self {
        let adapter = Self::empty();
        adapter.load(include_str!("../../../../fixtures/demo.json"));
        adapter
    }

    pub fn load(&self, json: &str) {
        let fixture: Fixture = serde_json::from_str(json).expect("fixture 格式错误");
        let mut pages = self.pages.lock().unwrap();
        let mut blocks = self.blocks.lock().unwrap();
        for page in fixture.pages {
            pages.push(page.meta.clone());
            // fixture 里是嵌套树，内部统一存平铺列表
            let mut flat = Vec::new();
            flatten_fixture(&page.blocks, &page.meta.id, None, &mut flat);
            blocks.insert(page.meta.id.clone(), flat);
        }
    }

    /// 已处理的调用次数。用来验证编译器确实把多次编辑合并掉了。
    pub fn calls(&self) -> usize {
        self.calls.load(Ordering::Relaxed)
    }

    fn tick(&self) -> usize {
        self.calls.fetch_add(1, Ordering::Relaxed);
        self.seq.fetch_add(1, Ordering::Relaxed)
    }

    fn id_of_page_containing(&self, block_id: &str) -> Option<String> {
        let blocks = self.blocks.lock().unwrap();
        blocks
            .iter()
            .find(|(_, flat)| flat.iter().any(|b| b.id == block_id))
            .map(|(page, _)| page.clone())
    }
}

/// 从平铺列表里按 parent_id 重建树。
fn collect(flat: &[Block], parent: Option<&str>) -> Vec<Block> {
    flat.iter()
        .filter(|b| b.parent_id.as_deref() == parent)
        .map(|b| {
            let mut node = b.clone();
            node.children = collect(flat, Some(&b.id));
            node
        })
        .collect()
}

/// 把 fixture 里的嵌套树拍平成带 parent_id 的列表。
fn flatten_fixture(blocks: &[Block], page_id: &str, parent: Option<&str>, out: &mut Vec<Block>) {
    for b in blocks {
        let mut node = b.clone();
        node.page_id = page_id.to_string();
        node.parent_id = parent.map(|s| s.to_string());
        let children = std::mem::take(&mut node.children);
        out.push(node);
        flatten_fixture(&children, page_id, Some(&b.id), out);
    }
}

/// 把种子树摊平成待写入的块列表，同时分配真实 ID。/// 父子关系在递归过程中直接接上新 ID，所以不需要事后重写。
fn flatten_into(
    seeds: &[BlockSeed],
    page_id: &str,
    parent: Option<&str>,
    seq: &AtomicUsize,
    out: &mut Vec<Block>,
) {
    for seed in seeds {
        // 沿用调用方给的 local_id。真 API 会分配新 id，那时由 outbox 回写映射；
        // 在本地适配器里保持 id 稳定，客户端后续编辑才能对得上。
        let new_id = if seed.local_id.is_empty() {
            format!("blk_{}", seq.fetch_add(1, Ordering::Relaxed))
        } else {
            seed.local_id.clone()
        };
        out.push(Block {
            id: new_id.clone(),
            page_id: page_id.to_string(),
            parent_id: parent.map(|s| s.to_string()),
            ord: 0,
            kind: seed.kind.clone(),
            text: seed.text.clone(),
            children: Vec::new(),
            readonly: false,
            base_version: None,
        });
        flatten_into(&seed.children, page_id, Some(&new_id), seq, out);
    }
}

#[async_trait]
impl NotionAdapter for MockAdapter {
    async fn list_pages(&self) -> Result<Vec<PageMeta>, AdapterError> {
        self.tick();
        Ok(self.pages.lock().unwrap().clone())
    }

    async fn get_page(&self, page_id: &str) -> Result<PageContent, AdapterError> {
        self.tick();
        let meta = self
            .pages
            .lock()
            .unwrap()
            .iter()
            .find(|p| p.id == page_id)
            .cloned()
            .ok_or_else(|| AdapterError::NotFound(page_id.to_string()))?;
        let blocks = self.blocks.lock().unwrap();
        let flat = blocks
            .get(page_id)
            .ok_or_else(|| AdapterError::NotFound(page_id.to_string()))?;
        Ok(PageContent {
            page: meta,
            blocks: collect(flat, None),
        })
    }

    async fn get_children(&self, block_id: &str) -> Result<Vec<Block>, AdapterError> {
        self.tick();
        // 传进来的可能直接是页面 ID
        let is_page = {
            let pages = self.pages.lock().unwrap();
            pages.iter().any(|p| p.id == block_id)
        };
        if is_page {
            return self.get_page(block_id).await.map(|c| c.blocks);
        }
        let page = self
            .id_of_page_containing(block_id)
            .ok_or_else(|| AdapterError::NotFound(block_id.to_string()))?;
        let blocks = self.blocks.lock().unwrap();
        let flat = blocks
            .get(&page)
            .ok_or_else(|| AdapterError::NotFound(page.clone()))?;
        Ok(collect(flat, Some(block_id)))
    }

    async fn append_children(
        &self,
        parent: &ParentTarget,
        anchor: &Anchor,
        children: &[BlockSeed],
    ) -> Result<Vec<Block>, AdapterError> {
        self.tick();
        let parent_id = match parent {
            ParentTarget::Id(id) => id.clone(),
            ParentTarget::PreviousCreated => {
                return Err(AdapterError::Api {
                    status: 501,
                    message: "PreviousCreated 需要由执行器替换成真实 ID".into(),
                })
            }
        };

        // 父节点可能是页面，也可能是块
        let is_page = self
            .pages
            .lock()
            .unwrap()
            .iter()
            .any(|p| p.id == parent_id);
        let page_id = if is_page {
            parent_id.clone()
        } else {
            self.id_of_page_containing(&parent_id)
                .ok_or_else(|| AdapterError::NotFound(parent_id.clone()))?
        };

        // 直接挂在页面下的块用 parent_id = None 表示根节点
        let seed_parent = if parent_id == page_id {
            None
        } else {
            Some(parent_id.as_str())
        };

        let mut flat_new = Vec::new();
        flatten_into(children, &page_id, seed_parent, &self.seq, &mut flat_new);

        let created: Vec<Block> = flat_new
            .iter()
            .filter(|b| b.parent_id.as_deref() == seed_parent)
            .cloned()
            .collect();

        let mut all = self.blocks.lock().unwrap();
        let flat = all.entry(page_id).or_default();

        let insert_at = match anchor {
            Anchor::Start => 0,
            Anchor::AfterPreviousChunk => flat.len(),
            Anchor::After { id } => {
                let idx = flat
                    .iter()
                    .position(|b| b.id == *id)
                    .ok_or_else(|| AdapterError::NotFound(format!("锚点块 {}", id)))?;
                // 跳过该块的整棵子树，插在子树之后
                let mut end = idx + 1;
                while end < flat.len() {
                    let mut cursor = flat[end].parent_id.clone();
                    let mut inside = false;
                    while let Some(ancestor) = cursor {
                        if ancestor == *id {
                            inside = true;
                            break;
                        }
                        cursor = flat
                            .iter()
                            .find(|b| b.id == ancestor)
                            .and_then(|b| b.parent_id.clone());
                    }
                    if !inside {
                        break;
                    }
                    end += 1;
                }
                end
            }
        };
        flat.splice(insert_at..insert_at, flat_new);
        Ok(created)
    }

    async fn update_block(&self, id: &str, patch: &BlockPatch) -> Result<Block, AdapterError> {
        self.tick();
        let mut all = self.blocks.lock().unwrap();

        if patch.archived == Some(true) {
            for flat in all.values_mut() {
                if let Some(pos) = flat.iter().position(|b| b.id == id) {
                    return Ok(flat.remove(pos));
                }
            }
            return Err(AdapterError::NotFound(id.to_string()));
        }

        for flat in all.values_mut() {
            if let Some(b) = flat.iter_mut().find(|b| b.id == id) {
                if b.readonly {
                    return Err(AdapterError::Api {
                        status: 400,
                        message: "该块只读".into(),
                    });
                }
                if let Some(text) = &patch.text {
                    b.text = text.clone();
                }
                if let Some(checked) = patch.checked {
                    if let BlockKind::ToDo { checked: c } = &mut b.kind {
                        *c = checked;
                    }
                }
                if let Some(lang) = &patch.language {
                    if let BlockKind::Code { language } = &mut b.kind {
                        *language = lang.clone();
                    }
                }
                return Ok(b.clone());
            }
        }
        Err(AdapterError::NotFound(id.to_string()))
    }

    async fn delete_block(&self, id: &str) -> Result<(), AdapterError> {
        self.tick();
        let mut all = self.blocks.lock().unwrap();
        for flat in all.values_mut() {
            if flat.iter().any(|b| b.id == id) {
                // 连同子树一起删
                let mut doomed = vec![id.to_string()];
                let mut i = 0;
                while i < doomed.len() {
                    let current = doomed[i].clone();
                    for b in flat.iter() {
                        if b.parent_id.as_deref() == Some(&current) {
                            doomed.push(b.id.clone());
                        }
                    }
                    i += 1;
                }
                flat.retain(|b| !doomed.contains(&b.id));
                return Ok(());
            }
        }
        Err(AdapterError::NotFound(id.to_string()))
    }

    async fn create_page(
        &self,
        parent: &ParentRef,
        title: &str,
        children: &[BlockSeed],
    ) -> Result<PageMeta, AdapterError> {
        let id = format!("page_{}", self.tick());
        let meta = PageMeta {
            id: id.clone(),
            title: title.to_string(),
            icon: None,
            last_edited: None,
            parent_id: match parent {
                ParentRef::Page(p) | ParentRef::Block(p) => Some(p.clone()),
                ParentRef::Workspace => None,
            },
        };
        self.pages.lock().unwrap().push(meta.clone());
        let mut flat = Vec::new();
        flatten_into(children, &id, None, &self.seq, &mut flat);
        self.blocks.lock().unwrap().insert(id, flat);
        Ok(meta)
    }

    async fn update_page_title(&self, page: &str, title: &str) -> Result<(), AdapterError> {
        self.tick();
        let mut pages = self.pages.lock().unwrap();
        let p = pages
            .iter_mut()
            .find(|p| p.id == page)
            .ok_or_else(|| AdapterError::NotFound(page.to_string()))?;
        p.title = title.to_string();
        Ok(())
    }

    async fn archive_page(&self, page: &str) -> Result<(), AdapterError> {
        self.tick();
        let mut pages = self.pages.lock().unwrap();
        let before = pages.len();
        pages.retain(|p| p.id != page);
        if pages.len() == before {
            return Err(AdapterError::NotFound(page.to_string()));
        }
        drop(pages);
        self.blocks.lock().unwrap().remove(page);
        Ok(())
    }

    async fn search(&self, query: &str) -> Result<Vec<SearchHit>, AdapterError> {
        self.tick();
        let q = query.to_lowercase();
        let mut hits = Vec::new();
        for p in self.pages.lock().unwrap().iter() {
            if p.title.to_lowercase().contains(&q) {
                hits.push(SearchHit {
                    id: p.id.clone(),
                    title: p.title.clone(),
                    kind: "page".into(),
                });
            }
        }
        let all = self.blocks.lock().unwrap();
        for (page, flat) in all.iter() {
            for b in flat {
                let text = b.text.to_plain();
                if text.to_lowercase().contains(&q) {
                    hits.push(SearchHit {
                        id: b.id.clone(),
                        title: text.chars().take(40).collect(),
                        kind: format!("{} · {}", page, b.kind.api_type()),
                    });
                }
            }
        }
        hits.truncate(20);
        Ok(hits)
    }

    async fn me(&self) -> Result<User, AdapterError> {
        self.tick();
        Ok(User {
            id: "user_demo".into(),
            name: "本地演示".into(),
            workspace: "opennotion demo".into(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn demo_workspace_loads() {
        let a = MockAdapter::demo();
        let pages = a.list_pages().await.unwrap();
        assert!(!pages.is_empty(), "演示数据至少应有一个页面");
        let content = a.get_page(&pages[0].id).await.unwrap();
        assert!(!content.blocks.is_empty(), "页面应有块");
    }

    #[tokio::test]
    async fn nested_children_are_rebuilt_into_a_tree() {
        let a = MockAdapter::demo();
        let page = a.get_page("page_start").await.unwrap();
        let parent = page
            .blocks
            .iter()
            .find(|b| !b.children.is_empty())
            .expect("演示数据里应有带子块的块");
        assert_eq!(parent.children.len(), 1);
    }

    #[tokio::test]
    async fn append_then_update_roundtrip() {
        let a = MockAdapter::demo();
        let created = a
            .append_children(
                &ParentTarget::Id("page_start".into()),
                &Anchor::AfterPreviousChunk,
                &[BlockSeed::paragraph("新加的一段")],
            )
            .await
            .unwrap();
        assert_eq!(created.len(), 1);

        let updated = a
            .update_block(
                &created[0].id,
                &BlockPatch::with_text(crate::rich_text::RichText::plain("改过了")),
            )
            .await
            .unwrap();
        assert_eq!(updated.text.to_plain(), "改过了");

        let content = a.get_page("page_start").await.unwrap();
        assert!(content.blocks.iter().any(|b| b.id == created[0].id));
    }

    #[tokio::test]
    async fn append_after_anchor_skips_the_subtree() {
        let a = MockAdapter::demo();
        // b_try_3 有一个子块 b_try_3_1；新块应作为兄弟紧随其后，而不是落到页面末尾
        let created = a
            .append_children(
                &ParentTarget::Id("page_start".into()),
                &Anchor::After {
                    id: "b_try_3".into(),
                },
                &[BlockSeed::paragraph("插在子树后")],
            )
            .await
            .unwrap();

        let page = a.get_page("page_start").await.unwrap();
        let ids: Vec<&str> = page.blocks.iter().map(|b| b.id.as_str()).collect();
        let anchor_idx = ids.iter().position(|i| *i == "b_try_3").unwrap();
        let new_idx = ids.iter().position(|i| *i == created[0].id).unwrap();

        assert_eq!(new_idx, anchor_idx + 1, "新块应紧跟锚点，不能落到末尾");
        assert_eq!(
            page.blocks[anchor_idx].children.len(),
            1,
            "原子块不受影响"
        );
    }

    #[tokio::test]
    async fn delete_removes_whole_subtree() {
        let a = MockAdapter::empty();
        a.load(r#"{"pages":[{"meta":{"id":"p1","title":"T"},"blocks":[]}]}"#);

        let mut parent = BlockSeed::paragraph("父");
        parent.children = vec![BlockSeed::paragraph("子")];

        let created = a
            .append_children(&ParentTarget::Id("p1".into()), &Anchor::Start, &[parent])
            .await
            .unwrap();
        assert_eq!(created.len(), 1, "只返回顶层块");

        let page = a.get_page("p1").await.unwrap();
        assert_eq!(page.blocks[0].children.len(), 1);

        a.delete_block(&created[0].id).await.unwrap();
        let page = a.get_page("p1").await.unwrap();
        assert!(page.blocks.is_empty(), "父块被删后子块也应消失");
    }

    #[tokio::test]
    async fn readonly_block_rejects_writes() {
        let a = MockAdapter::demo();
        let err = a
            .update_block(
                "b_spec_unknown",
                &BlockPatch::with_text(crate::rich_text::RichText::plain("x")),
            )
            .await
            .unwrap_err();
        assert_eq!(err, AdapterError::Api {
            status: 400,
            message: "该块只读".into()
        });
    }
}
