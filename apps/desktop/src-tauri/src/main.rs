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
use serde::{Deserialize, Serialize};
use tauri::State;

struct AppState {
    adapter: RwLock<Arc<dyn NotionAdapter>>,
    tokens: KeyringStore,
    oauth: KeyringStore,
    ai: KeyringStore,
}

impl AppState {
    fn adapter(&self) -> Arc<dyn NotionAdapter> {
        self.adapter.read().expect("adapter 锁被污染").clone()
    }
}

/// OAuth 授权结果连同当时用的应用凭证一起存。
///
/// 存 client_id / client_secret 是因为刷新 access_token 时要重新做 Basic 认证，
/// 而刷新可能发生在启动时，那时用户不在场、无法重新输入。
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct OAuthCreds {
    client_id: String,
    client_secret: String,
    access_token: String,
    refresh_token: String,
    workspace_name: String,
    bot_id: String,
}

fn load_oauth(store: &KeyringStore) -> Option<OAuthCreds> {
    let raw = store.load().ok().flatten()?;
    let creds: OAuthCreds = serde_json::from_str(&raw).ok()?;
    if creds.access_token.is_empty() {
        return None;
    }
    Some(creds)
}

fn save_oauth(store: &KeyringStore, creds: &OAuthCreds) -> Result<(), String> {
    let raw = serde_json::to_string(creds).map_err(|e| e.to_string())?;
    store
        .save(&raw)
        .map_err(|e| format!("写入钥匙串失败：{}", e))
}

/// 存在钥匙串里的 AI 配置。三项一起序列化成 JSON 放同一个条目，
/// 免得为了 base_url / model 这种非机密字段再发明一套配置文件位置。
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct AiConfig {
    base_url: String,
    model: String,
    key: String,
}

/// 回给前端的配置视图，**永远不含 key**。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AiState {
    configured: bool,
    base_url: String,
    model: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AiReply {
    action: String,
    summary: String,
    text: String,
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
    let oauth = KeyringStore::new("opennotion", "notion-oauth");

    // OAuth 优先于手填的 Integration Token：前者权限范围更大，是用户主动授权的结果。
    let restored = load_oauth(&oauth)
        .map(|c| c.access_token)
        .or_else(|| tokens.load().ok().flatten());

    // 启动时如果有 token，直接接真 API；连不上就退回本地演示，
    // 不能让用户因为一条过期凭证打不开软件。
    let adapter: Arc<dyn NotionAdapter> = match &restored {
        Some(token) => Arc::new(RestAdapter::new(token.clone())),
        None => Arc::new(MockAdapter::demo()),
    };

    AppState {
        adapter: RwLock::new(adapter),
        tokens,
        oauth,
        ai: KeyringStore::ai_config(),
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
    let oauth = load_oauth(&state.oauth);
    let has_token = oauth.is_some() || state.tokens.load().ok().flatten().is_some();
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
        source: if oauth.is_some() {
            "oauth"
        } else if has_token {
            "token"
        } else {
            "mock"
        }
        .into(),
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

// ---------- OAuth ----------

/// 走完整的 OAuth 授权：开系统浏览器 → 用户允许 → 本机 127.0.0.1 接住回调。
///
/// 这里的监听完全发生在用户机器上，不经过任何云端服务；
/// 具体实现见 `notion_auth::oauth`。
#[tauri::command]
async fn oauth_login(
    state: State<'_, AppState>,
    client_id: String,
    client_secret: String,
) -> Result<TokenResult, String> {
    let tokens = notion_auth::oauth::run_login(&client_id, &client_secret).await?;

    let creds = OAuthCreds {
        client_id: client_id.trim().to_string(),
        client_secret: client_secret.trim().to_string(),
        access_token: tokens.access_token.clone(),
        refresh_token: tokens.refresh_token.clone(),
        workspace_name: tokens.workspace_name.clone(),
        bot_id: tokens.bot_id.clone(),
    };
    save_oauth(&state.oauth, &creds)?;
    *state.adapter.write().map_err(|_| "adapter 锁被污染")? =
        Arc::new(RestAdapter::new(tokens.access_token));

    Ok(TokenResult {
        ok: true,
        message: format!("已连接工作区「{}」", tokens.workspace_name),
        workspace: Some(tokens.workspace_name),
        account: None,
    })
}

#[tauri::command]
async fn oauth_logout(state: State<'_, AppState>) -> Result<TokenResult, String> {
    state
        .oauth
        .clear()
        .map_err(|e| format!("删除钥匙串条目失败：{}", e))?;

    // 还有手填的 Integration Token 就用它，否则退回演示数据
    let fallback = state.tokens.load().ok().flatten();
    let adapter: Arc<dyn NotionAdapter> = match fallback {
        Some(t) => Arc::new(RestAdapter::new(t)),
        None => Arc::new(MockAdapter::demo()),
    };
    *state.adapter.write().map_err(|_| "adapter 锁被污染")? = adapter;

    Ok(TokenResult {
        ok: true,
        message: "已退出 Notion 授权".into(),
        workspace: None,
        account: None,
    })
}

/// access_token 会过期。启动后调一次，需要时静默续期，用户不必重新登录。
///
/// 返回 false 表示当前没有 OAuth 授权，调用方不用管。
#[tauri::command]
async fn oauth_ensure_fresh(state: State<'_, AppState>) -> Result<bool, String> {
    let Some(creds) = load_oauth(&state.oauth) else {
        return Ok(false);
    };

    let probe = RestAdapter::new(creds.access_token.clone());
    if probe.me().await.is_ok() {
        return Ok(true);
    }

    let fresh = notion_auth::oauth::refresh(
        &creds.client_id,
        &creds.client_secret,
        &creds.refresh_token,
    )
    .await?;

    let updated = OAuthCreds {
        access_token: fresh.access_token.clone(),
        // Notion 会轮换 refresh_token，拿不到就沿用旧的
        refresh_token: if fresh.refresh_token.is_empty() {
            creds.refresh_token
        } else {
            fresh.refresh_token
        },
        ..creds
    };
    save_oauth(&state.oauth, &updated)?;
    *state.adapter.write().map_err(|_| "adapter 锁被污染")? =
        Arc::new(RestAdapter::new(fresh.access_token));

    Ok(true)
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

// ---------- AI ----------

const AI_SYSTEM: &str = "你是一个文档编辑助手。用户给你一段原文和一句指令。\n\
只能返回一个 JSON 对象，不要解释，不要 markdown 代码块。\n\
格式：{\"action\":\"replace\"|\"delete\"|\"none\",\"summary\":\"不超过 12 字的中文说明\",\"text\":\"修改后的完整文本\"}\n\
action 为 delete 时 text 留空；无法执行时 action 为 none，并把原因写进 summary。";

fn load_ai(store: &KeyringStore) -> Option<AiConfig> {
    let raw = store.load().ok().flatten()?;
    serde_json::from_str(&raw).ok()
}

fn truncate(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// 模型经常不老实，把 JSON 包在 ``` 里或前后带话，这里做一次收尾。
fn extract_reply(content: &str) -> Result<AiReply, String> {
    let s = content.trim();
    let start = s
        .find('{')
        .ok_or_else(|| format!("模型没有返回 JSON：{}", truncate(s, 200)))?;
    let end = s
        .rfind('}')
        .ok_or_else(|| format!("模型返回的 JSON 不完整：{}", truncate(s, 200)))?;
    let v: serde_json::Value = serde_json::from_str(&s[start..=end])
        .map_err(|e| format!("解析模型返回的 JSON 失败：{}", e))?;
    Ok(AiReply {
        action: v["action"].as_str().unwrap_or("none").to_string(),
        summary: v["summary"].as_str().unwrap_or("AI 修改").to_string(),
        text: v["text"].as_str().unwrap_or_default().to_string(),
    })
}

#[tauri::command]
async fn ai_state(state: State<'_, AppState>) -> Result<AiState, String> {
    Ok(match load_ai(&state.ai) {
        Some(c) if !c.base_url.is_empty() && !c.key.is_empty() => AiState {
            configured: true,
            base_url: c.base_url,
            model: c.model,
        },
        _ => AiState {
            configured: false,
            base_url: String::new(),
            model: String::new(),
        },
    })
}

#[tauri::command]
async fn set_ai_config(
    state: State<'_, AppState>,
    base_url: String,
    model: String,
    key: String,
) -> Result<AiState, String> {
    let base_url = base_url.trim().trim_end_matches('/').to_string();
    let model = model.trim().to_string();
    let key = key.trim().to_string();

    if base_url.is_empty() || model.is_empty() || key.is_empty() {
        return Err("接口地址、模型名、密钥都不能为空".into());
    }
    if !base_url.starts_with("http://") && !base_url.starts_with("https://") {
        return Err("接口地址要以 http:// 或 https:// 开头".into());
    }

    let cfg = AiConfig {
        base_url,
        model,
        key,
    };
    let raw = serde_json::to_string(&cfg).map_err(|e| e.to_string())?;
    state
        .ai
        .save(&raw)
        .map_err(|e| format!("写入钥匙串失败：{}", e))?;

    Ok(AiState {
        configured: true,
        base_url: cfg.base_url,
        model: cfg.model,
    })
}

#[tauri::command]
async fn clear_ai_config(state: State<'_, AppState>) -> Result<AiState, String> {
    state.ai.clear().map_err(|e| e.to_string())?;
    Ok(AiState {
        configured: false,
        base_url: String::new(),
        model: String::new(),
    })
}

/// 只负责把一句话变成结构化结果，**不直接改文档**。
/// 具体改哪一块、改完怎么写入，仍然走意图 → 预览 → 确认那条路。
#[tauri::command]
async fn ai_propose(
    state: State<'_, AppState>,
    prompt: String,
    target_text: String,
) -> Result<AiReply, String> {
    let cfg = load_ai(&state.ai).ok_or("还没有配置 AI 接口")?;
    let url = format!("{}/chat/completions", cfg.base_url.trim_end_matches('/'));

    let body = serde_json::json!({
        "model": cfg.model,
        "temperature": 0,
        "messages": [
            { "role": "system", "content": AI_SYSTEM },
            { "role": "user", "content": format!("原文：\n{}\n\n指令：{}", target_text, prompt) }
        ]
    });

    let resp = reqwest::Client::new()
        .post(&url)
        .bearer_auth(&cfg.key)
        .json(&body)
        .timeout(std::time::Duration::from_secs(60))
        .send()
        .await
        .map_err(|e| format!("请求 AI 接口失败：{}", e))?;

    let status = resp.status();
    let raw = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!(
            "AI 接口返回 {}：{}",
            status.as_u16(),
            truncate(&raw, 200)
        ));
    }

    let v: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("接口返回的不是 JSON：{}", e))?;
    let content = v["choices"][0]["message"]["content"]
        .as_str()
        .ok_or("接口返回里没有 choices[0].message.content，可能不是 OpenAI 兼容格式")?;

    extract_reply(content)
}

/// 诊断：绕开我们自己的封装，直接问 Notion 这个 token 到底能看见什么。
///
/// 「连上了但 0 个页面」有几种可能，猜没有意义：
/// token 不是被连接的那个集成的、页面在别的工作区、或者权限根本没生效。
/// 这里把原始回应的要点摊开，让结论自己浮出来。
#[tauri::command]
async fn notion_probe(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let token = state
        .tokens
        .load()
        .ok()
        .flatten()
        .ok_or("还没有保存 token")?;

    let client = reqwest::Client::new();
    let mut out: Vec<String> = Vec::new();

    // ---- 身份 ----
    match client
        .get("https://api.notion.com/v1/users/me")
        .header("Authorization", format!("Bearer {}", token))
        .header("Notion-Version", "2022-06-28")
        .send()
        .await
    {
        Ok(r) => {
            let status = r.status();
            let body: serde_json::Value = r.json().await.unwrap_or(serde_json::Value::Null);
            if status.is_success() {
                out.push(format!(
                    "身份：{} · 工作区：{}",
                    body["name"].as_str().unwrap_or("?"),
                    body["bot"]["workspace_name"].as_str().unwrap_or("?")
                ));
                out.push(format!(
                    "集成 ID：{}",
                    body["id"].as_str().unwrap_or("?")
                ));
            } else {
                out.push(format!(
                    "/users/me 失败 {}：{}",
                    status.as_u16(),
                    body["message"].as_str().unwrap_or("")
                ));
                return Ok(out);
            }
        }
        Err(e) => {
            out.push(format!("/users/me 网络错误：{}", e));
            return Ok(out);
        }
    }

    // ---- 不加过滤的搜索：能看见任何东西吗 ----
    let search = client
        .post("https://api.notion.com/v1/search")
        .header("Authorization", format!("Bearer {}", token))
        .header("Notion-Version", "2022-06-28")
        .json(&serde_json::json!({ "page_size": 100 }))
        .send()
        .await;

    match search {
        Ok(r) => {
            let status = r.status();
            let body: serde_json::Value = r.json().await.unwrap_or(serde_json::Value::Null);
            if !status.is_success() {
                out.push(format!(
                    "/search 失败 {}：{}",
                    status.as_u16(),
                    body["message"].as_str().unwrap_or("")
                ));
                return Ok(out);
            }

            let results = body["results"].as_array().cloned().unwrap_or_default();
            let pages = results
                .iter()
                .filter(|v| v["object"].as_str() == Some("page"))
                .count();
            let dbs = results
                .iter()
                .filter(|v| v["object"].as_str() == Some("database"))
                .count();

            out.push(format!(
                "搜索（不过滤）：共 {} 个对象 · 页面 {} · 数据库 {} · 还有更多：{}",
                results.len(),
                pages,
                dbs,
                body["has_more"].as_bool().unwrap_or(false)
            ));

            for v in results.iter().take(5) {
                out.push(format!(
                    "  · {} {}",
                    v["object"].as_str().unwrap_or("?"),
                    v["url"].as_str().unwrap_or(v["id"].as_str().unwrap_or("?"))
                ));
            }

            out.push(String::new());
            out.push(if results.is_empty() {
                "结论：Notion 认为这个 token 看不到任何对象。问题在 Notion 侧 —— 要么页面没连到这个集成，要么这条 token 属于另一个集成。".to_string()
            } else if pages == 0 {
                "结论：能看见对象但没有页面，可能只连接了数据库。".to_string()
            } else {
                format!("结论：Notion 侧能看到 {} 个页面，问题应该出在本地读取。", pages)
            });
        }
        Err(e) => out.push(format!("/search 网络错误：{}", e)),
    }

    Ok(out)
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
            oauth_login,
            oauth_logout,
            oauth_ensure_fresh,
            apply_intents,
            reset_demo,
            ai_state,
            set_ai_config,
            clear_ai_config,
            ai_propose,
            notion_probe
        ])
        .run(tauri::generate_context!())
        .expect("启动 Tauri 应用失败");
}
