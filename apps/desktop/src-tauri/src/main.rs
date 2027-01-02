#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! 桌面宿主。
//!
//! 职责只有三件：持有适配器、把前端传来的意图交给 notion-core 编译、
//! 按顺序执行编译结果。业务规则一行都不在这里。
//!
//! 适配器是可替换的：
//! - 没设置 token → MockAdapter（读 fixtures/demo.json，纯本地）
//! - 设置过 token → RestAdapter（直连 api.notion.com）
//!
//! token 只存在于 Rust 侧和系统钥匙串里，前端永远拿不到。

use std::sync::{Arc, RwLock};

use notion_auth::{looks_like_token, KeyringStore, TokenStore};
use notion_core::{
    compile, ApiCall, Intent, MockAdapter, NotionAdapter, PageContent, PageMeta, RestAdapter,
    SearchHit, User,
};
use serde::Serialize;
use tauri::State;

struct AppState {
    adapter: RwLock<Arc<dyn NotionAdapter>>,
    tokens: KeyringStore,
}

impl AppState {
    fn adapter(&self) -> Arc<dyn NotionAdapter> {
        self.adapter.read().expect("adapter 锁被污染").clone()
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AuthState {
    configured: bool,
    source: String,
    workspace: Option<String>,
    account: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TokenResult {
    ok: bool,
    message: String,
    workspace: Option<String>,
    account: Option<String>,
}

fn build_state() -> AppState {
    let tokens = KeyringStore::opennotion();

    // 启动时如果有 token，直接接真 API；连不上就退回本地演示，
    // 不能让用户因为一条过期凭证打不开软件。
    let restored = tokens.load().ok().flatten();
    let adapter: Arc<dyn NotionAdapter> = match &restored {
        Some(token) => Arc::new(RestAdapter::new(token.clone())),
        None => Arc::new(MockAdapter::demo()),
    };

    AppState {
        adapter: RwLock::new(adapter),
        tokens,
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

#[tauri::command]
async fn auth_state(state: State<'_, AppState>) -> Result<AuthState, String> {
    let has_token = state.tokens.load().ok().flatten().is_some();
    let (workspace, account) = if has_token {
        match state.adapter().me().await {
            Ok(u) => (Some(u.workspace), Some(u.name)),
            Err(_) => (None, None),
        }
    } else {
        (None, None)
    };
    Ok(AuthState {
        configured: has_token,
        source: if has_token { "token" } else { "mock" }.into(),
        workspace,
        account,
    })
}

/// 先验证再落盘：token 存不住比 token 无效更让人困惑。
#[tauri::command]
async fn set_token(state: State<'_, AppState>, token: String) -> Result<TokenResult, String> {
    let token = token.trim().to_string();
    if !looks_like_token(&token) {
        return Ok(TokenResult {
            ok: false,
            message: "这看起来不是一条 Integration Token（应当是一长串、不含空格和等号）".into(),
            workspace: None,
            account: None,
        });
    }

    let adapter = RestAdapter::new(token.clone());
    match adapter.me().await {
        Ok(user) => {
            state
                .tokens
                .save(&token)
                .map_err(|e| format!("验证通过，但写入钥匙串失败：{}", e))?;
            *state.adapter.write().map_err(|_| "adapter 锁被污染")? = Arc::new(adapter);
            Ok(TokenResult {
                ok: true,
                message: format!("已连接工作区「{}」", user.workspace),
                workspace: Some(user.workspace),
                account: Some(user.name),
            })
        }
        Err(notion_core::AdapterError::Unauthorized) => Ok(TokenResult {
            ok: false,
            message: "Notion 拒绝了这个 token，请确认复制完整、且集成未被撤销".into(),
            workspace: None,
            account: None,
        }),
        Err(e) => Ok(TokenResult {
            ok: false,
            message: format!("连接失败：{}", e),
            workspace: None,
            account: None,
        }),
    }
}

#[tauri::command]
async fn clear_token(state: State<'_, AppState>) -> Result<TokenResult, String> {
    state
        .tokens
        .clear()
        .map_err(|e| format!("删除钥匙串条目失败：{}", e))?;
    *state.adapter.write().map_err(|_| "adapter 锁被污染")? = Arc::new(MockAdapter::demo());
    Ok(TokenResult {
        ok: true,
        message: "已断开，回到本地演示数据".into(),
        workspace: None,
        account: None,
    })
}

/// 前端只发意图；合并成几次调用、按什么顺序发，全由编译器决定。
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
            } => adapter.append_children(&parent, &anchor, &children).await.map(|_| ()),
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
            } => adapter.create_page(&parent, &title, &children).await.map(|_| ()),
        };
        result.map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
async fn reset_demo(state: State<'_, AppState>) -> Result<(), String> {
    *state.adapter.write().map_err(|_| "adapter 锁被污染")? = Arc::new(MockAdapter::demo());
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
            auth_state,
            set_token,
            clear_token,
            apply_intents,
            reset_demo
        ])
        .run(tauri::generate_context!())
        .expect("启动 Tauri 应用失败");
}
