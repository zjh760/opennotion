#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! 桌面宿主。
//!
//! 这里只做三件事：持有适配器、把前端传来的意图交给 notion-core 编译、
//! 把编译结果按顺序执行。不含任何业务规则——合并、切分、限流的逻辑在
//! crates/notion-core 里，PC / 安卓两端共用。
//!
//! 目前接的是 MockAdapter（读仓库根目录的 fixtures/demo.json）。
//! 换成真 API 时只改 `build_state()` 里的这一行，其余不动。

use std::sync::{Arc, RwLock};

use notion_core::{
    compile, ApiCall, Intent, MockAdapter, NotionAdapter, PageContent, PageMeta, SearchHit, User,
};
use tauri::State;

struct AppState {
    /// 用 RwLock 包一层是为了支持「重置演示数据」时整体替换
    adapter: RwLock<Arc<MockAdapter>>,
}

impl AppState {
    fn adapter(&self) -> Arc<MockAdapter> {
        self.adapter
            .read()
            .expect("adapter 锁被污染")
            .clone()
    }
}

fn build_state() -> AppState {
    AppState {
        adapter: RwLock::new(Arc::new(MockAdapter::demo())),
    }
}

#[tauri::command]
async fn list_pages(state: State<'_, AppState>) -> Result<Vec<PageMeta>, String> {
    let adapter = state.adapter();
    adapter.list_pages().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_page(state: State<'_, AppState>, page_id: String) -> Result<PageContent, String> {
    let adapter = state.adapter();
    adapter.get_page(&page_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn search(state: State<'_, AppState>, query: String) -> Result<Vec<SearchHit>, String> {
    let adapter = state.adapter();
    adapter.search(&query).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn me(state: State<'_, AppState>) -> Result<User, String> {
    let adapter = state.adapter();
    adapter.me().await.map_err(|e| e.to_string())
}

/// 前端只发意图；合并成几次调用、按什么顺序发，全部由编译器决定。
#[tauri::command]
async fn apply_intents(state: State<'_, AppState>, intents: Vec<Intent>) -> Result<(), String> {
    let adapter = state.adapter();
    let calls = compile(&intents).map_err(|e| e.to_string())?;

    for call in calls {
        let result = match call {
            ApiCall::AppendChildren {
                parent,
                anchor,
                children,
            } => adapter
                .append_children(&parent, &anchor, &children)
                .await
                .map(|_| ()),
            ApiCall::UpdateBlock { id, patch } => {
                adapter.update_block(&id, &patch).await.map(|_| ())
            }
            ApiCall::DeleteBlock { id } => adapter.delete_block(&id).await,
            ApiCall::UpdatePageTitle { page, title } => {
                adapter.update_page_title(&page, &title).await
            }
            ApiCall::ArchivePage { page } => adapter.archive_page(&page).await,
            ApiCall::CreatePage {
                parent,
                title,
                children,
            } => adapter
                .create_page(&parent, &title, &children)
                .await
                .map(|_| ()),
        };
        result.map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
async fn reset_demo(state: State<'_, AppState>) -> Result<(), String> {
    let fresh = Arc::new(MockAdapter::demo());
    let mut slot = state.adapter.write().map_err(|_| "adapter 锁被污染".to_string())?;
    *slot = fresh;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(build_state())
        .invoke_handler(tauri::generate_handler![
            list_pages,
            get_page,
            search,
            me,
            apply_intents,
            reset_demo
        ])
        .run(tauri::generate_context!())
        .expect("启动 Tauri 应用失败");
}
