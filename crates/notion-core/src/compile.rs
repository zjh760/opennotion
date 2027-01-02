use serde::{Deserialize, Serialize};

use crate::block::{BlockPatch, BlockSeed};
use crate::intent::{Intent, ParentRef};
use crate::rich_text::RichText;

/// 单次创建请求里 children 数组的上限（含嵌套块）。
pub const MAX_CHILDREN_PER_REQUEST: usize = 100;

/// 插入位置。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "anchor", rename_all = "snake_case")]
pub enum Anchor {
    /// 插到最前
    Start,
    /// 插到指定块之后
    After { id: String },
    /// 接在上一批创建出来的最后一个块之后。
    /// 执行器用上一批响应里的最后一个 ID 替换它。
    AfterPreviousChunk,
}

/// 插入目标父节点。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "target", rename_all = "snake_case")]
pub enum ParentTarget {
    Id(String),
    /// 上一次调用创建出来的对象。用于 `CreatePage` 超限后追加子块。
    PreviousCreated,
}

/// 编译器输出：一个可以照顺序执行的调用序列。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "call", rename_all = "snake_case")]
pub enum ApiCall {
    CreatePage {
        parent: ParentRef,
        title: String,
        children: Vec<BlockSeed>,
    },
    AppendChildren {
        parent: ParentTarget,
        anchor: Anchor,
        children: Vec<BlockSeed>,
    },
    UpdateBlock {
        id: String,
        patch: BlockPatch,
    },
    DeleteBlock {
        id: String,
    },
    UpdatePageTitle {
        page: String,
        title: String,
    },
    ArchivePage {
        page: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CompileError {
    #[error("单个块子树有 {nodes} 个节点，超过单次请求上限 {max}，请拆成多次插入")]
    BlockTreeTooLarge { nodes: usize, max: usize },
}

/// 把意图序列压缩、切分成可执行的 API 调用序列。
///
/// 三个关键变换：
/// 1. 同一块的多次 `UpdateBlock` 合并成一次 PATCH；
/// 2. 超过 100 个节点的插入切成多批，后续批次锚定上一批的尾部；
/// 3. `MoveBlocks` 展开成「删除 + 在目标位置重建」。
pub fn compile(intents: &[Intent]) -> Result<Vec<ApiCall>, CompileError> {
    let mut calls: Vec<ApiCall> = Vec::new();

    for intent in intents {
        match intent {
            Intent::CreatePage {
                parent,
                title,
                children,
            } => {
                let chunks = chunk_seeds(children)?;
                let Some((first, rest)) = chunks.split_first() else {
                    calls.push(ApiCall::CreatePage {
                        parent: parent.clone(),
                        title: title.clone(),
                        children: Vec::new(),
                    });
                    continue;
                };
                calls.push(ApiCall::CreatePage {
                    parent: parent.clone(),
                    title: title.clone(),
                    children: first.clone(),
                });
                for chunk in rest {
                    calls.push(ApiCall::AppendChildren {
                        parent: ParentTarget::PreviousCreated,
                        anchor: Anchor::AfterPreviousChunk,
                        children: chunk.clone(),
                    });
                }
            }

            Intent::UpdatePageTitle { page, title } => {
                calls.push(ApiCall::UpdatePageTitle {
                    page: page.clone(),
                    title: title.clone(),
                });
            }

            Intent::ArchivePage { page } => {
                calls.push(ApiCall::ArchivePage { page: page.clone() });
            }

            Intent::InsertBlocks {
                parent,
                after,
                blocks,
            } => {
                if blocks.is_empty() {
                    continue;
                }
                let chunks = chunk_seeds(blocks)?;
                for (i, chunk) in chunks.into_iter().enumerate() {
                    let anchor = if i == 0 {
                        match after {
                            Some(id) => Anchor::After { id: id.clone() },
                            None => Anchor::Start,
                        }
                    } else {
                        Anchor::AfterPreviousChunk
                    };
                    calls.push(ApiCall::AppendChildren {
                        parent: ParentTarget::Id(parent.clone()),
                        anchor,
                        children: chunk,
                    });
                }
            }

            Intent::UpdateBlock { id, patch } => {
                if patch.is_empty() {
                    continue;
                }
                // 同一块可能被反复编辑：合并到已排队的调用里，而不是再发一次。
                if let Some(slot) = calls.iter_mut().rev().find_map(|c| match c {
                    ApiCall::UpdateBlock { id: cid, patch } if cid == id => Some(patch),
                    _ => None,
                }) {
                    *slot = slot.merged_with(patch);
                } else {
                    calls.push(ApiCall::UpdateBlock {
                        id: id.clone(),
                        patch: patch.clone(),
                    });
                }
            }

            Intent::DeleteBlocks { ids } => {
                for id in ids {
                    push_delete(&mut calls, id);
                }
            }

            Intent::MoveBlocks {
                ids,
                blocks,
                dest,
                after,
            } => {
                // API 没有移动端点：先删，再在目标位置重建。
                // 副作用是块会拿到新 ID，执行器必须回写映射表。
                for id in ids {
                    push_delete(&mut calls, id);
                }
                let chunks = chunk_seeds(blocks)?;
                for (i, chunk) in chunks.into_iter().enumerate() {
                    let anchor = if i == 0 {
                        match after {
                            Some(id) => Anchor::After { id: id.clone() },
                            None => Anchor::Start,
                        }
                    } else {
                        Anchor::AfterPreviousChunk
                    };
                    calls.push(ApiCall::AppendChildren {
                        parent: ParentTarget::Id(dest.clone()),
                        anchor,
                        children: chunk,
                    });
                }
            }
        }
    }

    Ok(calls)
}

fn push_delete(calls: &mut Vec<ApiCall>, id: &str) {
    let exists = calls
        .iter()
        .any(|c| matches!(c, ApiCall::DeleteBlock { id: existing } if existing == id));
    if !exists {
        calls.push(ApiCall::DeleteBlock { id: id.to_string() });
    }
}

/// 递归统计一条种子树里的块总数。
fn count_nodes(seed: &BlockSeed) -> usize {
    1 + seed.children.iter().map(count_nodes).sum::<usize>()
}

/// 规范化文本（切到 2000 字符以内）并按节点总数切批。
fn chunk_seeds(seeds: &[BlockSeed]) -> Result<Vec<Vec<BlockSeed>>, CompileError> {
    let mut out: Vec<Vec<BlockSeed>> = Vec::new();
    let mut current: Vec<BlockSeed> = Vec::new();
    let mut current_count = 0usize;

    for seed in seeds {
        let nodes = count_nodes(seed);
        if nodes > MAX_CHILDREN_PER_REQUEST {
            return Err(CompileError::BlockTreeTooLarge {
                nodes,
                max: MAX_CHILDREN_PER_REQUEST,
            });
        }
        if current_count + nodes > MAX_CHILDREN_PER_REQUEST && !current.is_empty() {
            out.push(std::mem::take(&mut current));
            current_count = 0;
        }
        current.push(normalize(seed));
        current_count += nodes;
    }
    if !current.is_empty() {
        out.push(current);
    }
    Ok(out)
}

fn normalize(seed: &BlockSeed) -> BlockSeed {
    BlockSeed {
        local_id: seed.local_id.clone(),
        kind: seed.kind.clone(),
        text: RichText {
            spans: seed.text.to_api_items(),
        },
        children: seed.children.iter().map(normalize).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn para(n: usize) -> Vec<BlockSeed> {
        (0..n).map(|i| BlockSeed::paragraph(format!("块 {}", i))).collect()
    }

    #[test]
    fn repeated_edits_on_same_block_collapse_to_one_patch() {
        let intents: Vec<Intent> = (0..11)
            .map(|i| Intent::UpdateBlock {
                id: "blk_1".into(),
                patch: BlockPatch::with_text(RichText::plain(format!("第 {} 版", i))),
            })
            .collect();

        let calls = compile(&intents).unwrap();
        assert_eq!(calls.len(), 1, "11 次编辑应当合并成 1 次 PATCH");
        match &calls[0] {
            ApiCall::UpdateBlock { patch, .. } => {
                assert_eq!(patch.text.as_ref().unwrap().to_plain(), "第 10 版");
            }
            other => panic!("期望 UpdateBlock，实际 {:?}", other),
        }
    }

    #[test]
    fn empty_patch_is_dropped() {
        let calls = compile(&[Intent::UpdateBlock {
            id: "blk_1".into(),
            patch: BlockPatch::default(),
        }])
        .unwrap();
        assert!(calls.is_empty());
    }

    #[test]
    fn inserts_over_100_blocks_split_into_batches() {
        let intent = Intent::InsertBlocks {
            parent: "page_1".into(),
            after: None,
            blocks: para(250),
        };
        let calls = compile(&[intent]).unwrap();
        assert_eq!(calls.len(), 3);
        match (&calls[0], &calls[1]) {
            (
                ApiCall::AppendChildren { children: a, anchor, .. },
                ApiCall::AppendChildren { children: b, anchor: a2, .. },
            ) => {
                assert_eq!(a.len(), 100);
                assert_eq!(b.len(), 100);
                assert_eq!(*anchor, Anchor::Start);
                assert_eq!(*a2, Anchor::AfterPreviousChunk);
            }
            _ => panic!("期望三次 AppendChildren"),
        }
    }

    #[test]
    fn nested_children_count_toward_the_limit() {
        // 一条树里 60 个节点 + 另一条 60 个 → 必须分两批
        let mut a = BlockSeed::paragraph("父");
        a.children = para(59);
        let mut b = BlockSeed::paragraph("父2");
        b.children = para(59);

        let calls = compile(&[Intent::InsertBlocks {
            parent: "page_1".into(),
            after: None,
            blocks: vec![a, b],
        }])
        .unwrap();
        assert_eq!(calls.len(), 2, "120 个节点不能塞进一次请求");
    }

    #[test]
    fn oversized_single_tree_is_rejected() {
        let mut seed = BlockSeed::paragraph("父");
        seed.children = para(120);
        let err = compile(&[Intent::InsertBlocks {
            parent: "page_1".into(),
            after: None,
            blocks: vec![seed],
        }])
        .unwrap_err();
        assert!(matches!(err, CompileError::BlockTreeTooLarge { .. }));
    }

    #[test]
    fn move_expands_to_delete_plus_recreate() {
        let calls = compile(&[Intent::MoveBlocks {
            ids: vec!["blk_a".into(), "blk_b".into()],
            blocks: vec![BlockSeed::paragraph("甲"), BlockSeed::paragraph("乙")],
            dest: "page_2".into(),
            after: Some("blk_x".into()),
        }])
        .unwrap();

        assert_eq!(calls.len(), 3);
        assert!(matches!(&calls[0], ApiCall::DeleteBlock { id } if id == "blk_a"));
        assert!(matches!(&calls[1], ApiCall::DeleteBlock { id } if id == "blk_b"));
        match &calls[2] {
            ApiCall::AppendChildren { parent, anchor, .. } => {
                assert_eq!(*parent, ParentTarget::Id("page_2".into()));
                assert_eq!(*anchor, Anchor::After { id: "blk_x".into() });
            }
            other => panic!("期望重建插入，实际 {:?}", other),
        }
    }

    #[test]
    fn duplicate_deletes_are_deduplicated() {
        let calls = compile(&[Intent::DeleteBlocks {
            ids: vec!["a".into(), "b".into(), "a".into()],
        }])
        .unwrap();
        assert_eq!(calls.len(), 2);
    }

    #[test]
    fn create_page_with_many_children_chains_appends() {
        let intent = Intent::CreatePage {
            parent: ParentRef::Workspace,
            title: "新页面".into(),
            children: para(150),
        };
        let calls = compile(&[intent]).unwrap();
        assert_eq!(calls.len(), 2);
        assert!(matches!(calls[0], ApiCall::CreatePage { .. }));
        match &calls[1] {
            ApiCall::AppendChildren {
                parent,
                anchor,
                children,
            } => {
                assert_eq!(*parent, ParentTarget::PreviousCreated);
                assert_eq!(*anchor, Anchor::AfterPreviousChunk);
                assert_eq!(children.len(), 50);
            }
            other => panic!("期望链式追加，实际 {:?}", other),
        }
    }

    #[test]
    fn long_text_is_split_at_compile_time() {
        let long = "字".repeat(crate::rich_text::MAX_TEXT_ITEM + 10);
        let calls = compile(&[Intent::InsertBlocks {
            parent: "p".into(),
            after: None,
            blocks: vec![BlockSeed::paragraph(long)],
        }])
        .unwrap();
        match &calls[0] {
            ApiCall::AppendChildren { children, .. } => {
                assert_eq!(children[0].text.spans.len(), 2, "2000 字符必须切成两段");
            }
            _ => unreachable!(),
        }
    }

    #[test]
    fn compiles_json_roundtrip() {
        let calls = compile(&[Intent::DeleteBlocks { ids: vec!["a".into()] }]).unwrap();
        let json = serde_json::to_string(&calls).unwrap();
        let back: Vec<ApiCall> = serde_json::from_str(&json).unwrap();
        assert_eq!(back, calls);
    }
}
