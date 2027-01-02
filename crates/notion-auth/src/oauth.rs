//! Notion OAuth（公开集成）。
//!
//! 流程：点登录 → 用系统浏览器打开 Notion 授权页 → 用户允许 →
//! 浏览器被重定向到 `http://127.0.0.1:8765/callback` → 本模块接住 code →
//! 换 access_token / refresh_token。
//!
//! 回调地址是**本机回环**，不是任何公网域名：
//! - `127.0.0.1` 的语义是「运行本程序的那台机器」，程序跑在谁的电脑上就指向谁
//! - 监听只存活到拿到 code 为止，随后立刻关闭
//! - 只绑回环地址，不绑 `0.0.0.0`，因此 Windows 不会弹防火墙授权
//!
//! 端口固定为 8765/8767/8769 三选一：Notion 要求回调地址精确匹配，
//! 不能随机端口，所以预先在集成后台把这几个都登记上，被占用时顺延。
//!
//! 这一段刻意放在 `notion-auth` 而不是 `src-tauri`：
//! 它不依赖 Tauri，因此可以在任何机器上编译和测试，
//! 不必先装好 webkit2gtk 之类的系统库。

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// 预先在 Notion 集成后台登记的回调端口，按顺序尝试。
pub const PORTS: [u16; 3] = [8765, 8767, 8769];

const AUTHORIZE_URL: &str = "https://api.notion.com/v1/oauth/authorize";
const TOKEN_URL: &str = "https://api.notion.com/v1/oauth/token";
const CALLBACK_PATH: &str = "/callback";

/// 用户在这个时间内没完成授权就放弃，避免端口被长期占着。
const WAIT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthTokens {
    pub access_token: String,
    pub refresh_token: String,
    pub bot_id: String,
    pub workspace_name: String,
}

/// 完整跑一次授权。返回的 token 由调用方存进钥匙串。
pub async fn run_login(client_id: &str, client_secret: &str) -> Result<OAuthTokens, String> {
    let client_id = client_id.trim();
    let client_secret = client_secret.trim();
    if client_id.is_empty() || client_secret.is_empty() {
        return Err("client_id 和 client_secret 都不能为空".into());
    }

    let (listener, port) = bind_first_free().await?;
    let redirect_uri = format!("http://127.0.0.1:{}{}", port, CALLBACK_PATH);
    let state = uuid::Uuid::new_v4().to_string();

    let url = format!(
        "{}?client_id={}&response_type=code&owner=user&redirect_uri={}&state={}",
        AUTHORIZE_URL,
        percent_encode(client_id),
        percent_encode(&redirect_uri),
        percent_encode(&state),
    );
    open_browser(&url)?;

    let (code, got_state) = wait_for_callback(listener).await?;
    if got_state != state {
        return Err("回调里的 state 与本次请求不匹配，已中止".into());
    }

    exchange(client_id, client_secret, &code, &redirect_uri).await
}

/// access_token 过期后用它续期。refresh_token 会随响应一起轮换，调用方要覆盖保存。
pub async fn refresh(
    client_id: &str,
    client_secret: &str,
    refresh_token: &str,
) -> Result<OAuthTokens, String> {
    let resp = reqwest::Client::new()
        .post(TOKEN_URL)
        .basic_auth(client_id.trim(), Some(client_secret.trim()))
        .json(&serde_json::json!({
            "grant_type": "refresh_token",
            "refresh_token": refresh_token,
        }))
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| format!("刷新 token 时网络错误：{}", e))?;

    parse_token_response(resp).await
}

async fn exchange(
    client_id: &str,
    client_secret: &str,
    code: &str,
    redirect_uri: &str,
) -> Result<OAuthTokens, String> {
    let resp = reqwest::Client::new()
        .post(TOKEN_URL)
        .basic_auth(client_id, Some(client_secret))
        .json(&serde_json::json!({
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": redirect_uri,
        }))
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| format!("用 code 换 token 时网络错误：{}", e))?;

    parse_token_response(resp).await
}

async fn parse_token_response(resp: reqwest::Response) -> Result<OAuthTokens, String> {
    let status = resp.status();
    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("解析响应失败：{}", e))?;

    if !status.is_success() {
        return Err(format!(
            "Notion 返回 {}：{}",
            status.as_u16(),
            body["error_description"]
                .as_str()
                .or_else(|| body["error"].as_str())
                .or_else(|| body["message"].as_str())
                .unwrap_or("没有给出原因")
        ));
    }

    let field = |k: &str| body[k].as_str().unwrap_or_default().to_string();
    let access_token = field("access_token");
    if access_token.is_empty() {
        return Err("响应里没有 access_token".into());
    }

    Ok(OAuthTokens {
        access_token,
        refresh_token: field("refresh_token"),
        bot_id: field("bot_id"),
        workspace_name: field("workspace_name"),
    })
}

async fn bind_first_free() -> Result<(TcpListener, u16), String> {
    let mut last = String::new();
    for port in PORTS {
        // 只绑回环地址：这既是安全边界，也让 Windows 不弹防火墙提示
        match TcpListener::bind(("127.0.0.1", port)).await {
            Ok(l) => return Ok((l, port)),
            Err(e) => last = format!("端口 {}：{}", port, e),
        }
    }
    Err(format!(
        "8765 / 8767 / 8769 都被占用，无法接收授权回调。请关掉占用这些端口的程序后重试。（最后一条错误：{}）",
        last
    ))
}

/// 等一次回调，接住 code 后立刻关掉连接。
///
/// `pub(crate)` 是为了让测试能直接驱动它，不必真的打开浏览器。
pub(crate) async fn wait_for_callback(listener: TcpListener) -> Result<(String, String), String> {
    let (mut socket, _) = tokio::time::timeout(WAIT, listener.accept())
        .await
        .map_err(|_| "等待授权超时（5 分钟），请重新点登录".to_string())?
        .map_err(|e| format!("接收授权回调失败：{}", e))?;

    // 只读到请求头结束为止，够解析首行就行
    let mut buf = Vec::new();
    let mut chunk = [0u8; 1024];
    loop {
        let n = socket
            .read(&mut chunk)
            .await
            .map_err(|e| format!("读取回调请求失败：{}", e))?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.len() > 16_384 {
            break;
        }
    }

    let head = String::from_utf8_lossy(&buf);
    let request_line = head.lines().next().unwrap_or_default();
    let target = request_line.split_whitespace().nth(1).unwrap_or("/");
    let (path, query) = match target.split_once('?') {
        Some((p, q)) => (p, q),
        None => (target, ""),
    };
    let params = parse_query(query);
    let get = |key: &str| {
        params
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.clone())
    };

    let (html, result) = if path != CALLBACK_PATH {
        (
            page("地址无效", "这不是授权回调地址。请回到应用重新点击登录。"),
            Err("收到的请求不是授权回调".to_string()),
        )
    } else if let Some(err) = get("error") {
        (
            page("授权未完成", &format!("Notion 返回：{}", err)),
            Err(format!("授权被拒绝：{}", err)),
        )
    } else if let Some(code) = get("code") {
        (
            page("授权成功", "可以关闭这个窗口，回到应用继续。"),
            Ok((code, get("state").unwrap_or_default())),
        )
    } else {
        (
            page("缺少参数", "回调里没有 code。"),
            Err("回调里没有 code".into()),
        )
    };

    let body = response_bytes(&html);
    let _ = socket.write_all(&body).await;
    let _ = socket.flush().await;

    result
}

fn page(title: &str, detail: &str) -> String {
    format!(
        "<!doctype html><meta charset=\"utf-8\"><title>{t}</title>\
         <style>body{{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;\
         font:16px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif;background:#faf9f5;color:#141413}}\
         div{{text-align:center}}h1{{font-size:20px;font-weight:600;margin:0 0 8px}}\
         p{{margin:0;color:#6b6862}}</style>\
         <div><h1>{t}</h1><p>{detail}</p></div>",
        t = title,
        detail = detail
    )
}

fn response_bytes(html: &str) -> Vec<u8> {
    let body = html.as_bytes();
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let mut out = head.into_bytes();
    out.extend_from_slice(body);
    out
}

fn parse_query(query: &str) -> Vec<(String, String)> {
    query
        .split('&')
        .filter(|s| !s.is_empty())
        .map(|pair| match pair.split_once('=') {
            Some((k, v)) => (percent_decode(k), percent_decode(v)),
            None => (percent_decode(pair), String::new()),
        })
        .collect()
}

fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
                match u8::from_str_radix(hex, 16) {
                    Ok(v) => {
                        out.push(v);
                        i += 3;
                    }
                    Err(_) => {
                        out.push(bytes[i]);
                        i += 1;
                    }
                }
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn open_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let spawned = {
        // 空字符串占位是 `start` 的规矩，否则会把带引号的 URL 当成窗口标题
        std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn()
    };

    #[cfg(target_os = "macos")]
    let spawned = std::process::Command::new("open").arg(url).spawn();

    #[cfg(all(unix, not(target_os = "macos")))]
    let spawned = std::process::Command::new("xdg-open").arg(url).spawn();

    spawned
        .map(|_| ())
        .map_err(|e| format!("无法打开系统浏览器：{}", e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpStream;

    /// 真的起一个监听，真的发一个 HTTP 请求过去，验证能接住 code。
    /// 这就是浏览器重定向到 127.0.0.1 时发生的事。
    #[tokio::test]
    async fn captures_code_from_loopback_callback() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();

        let server = tokio::spawn(async move { wait_for_callback(listener).await });

        let mut client = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let req = format!(
            "GET /callback?code=abc-123&state=xyz HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
            port
        );
        client.write_all(req.as_bytes()).await.unwrap();

        let (code, state) = server.await.unwrap().unwrap();
        assert_eq!(code, "abc-123");
        assert_eq!(state, "xyz");
    }

    #[tokio::test]
    async fn reports_denied_authorization() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move { wait_for_callback(listener).await });

        let mut client = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        client
            .write_all(b"GET /callback?error=access_denied HTTP/1.1\r\n\r\n")
            .await
            .unwrap();

        let err = server.await.unwrap().unwrap_err();
        assert!(err.contains("access_denied"), "实际错误：{}", err);
    }

    #[tokio::test]
    async fn rejects_wrong_path() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move { wait_for_callback(listener).await });

        let mut client = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        client
            .write_all(b"GET /favicon.ico HTTP/1.1\r\n\r\n")
            .await
            .unwrap();

        assert!(server.await.unwrap().is_err());
    }

    /// 回调必须回到 200 且响应体长度正确，否则浏览器会一直转圈。
    #[tokio::test]
    async fn answers_with_valid_http() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move { wait_for_callback(listener).await });

        let mut client = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        client
            .write_all(b"GET /callback?code=c&state=s HTTP/1.1\r\n\r\n")
            .await
            .unwrap();

        let mut resp = Vec::new();
        client.read_to_end(&mut resp).await.unwrap();
        let text = String::from_utf8_lossy(&resp);
        assert!(text.starts_with("HTTP/1.1 200 OK"), "实际开头：{}", &text[..30.min(text.len())]);
        assert!(text.contains("授权成功"));
    }

    #[test]
    fn encodes_query_values() {
        assert_eq!(
            percent_encode("http://127.0.0.1:8765/callback"),
            "http%3A%2F%2F127.0.0.1%3A8765%2Fcallback"
        );
        assert_eq!(percent_encode("a b&c"), "a%20b%26c");
    }

    #[test]
    fn decodes_roundtrip() {
        for s in [
            "http://127.0.0.1:8765/callback",
            "abcdef-1234",
            "带中文的值",
        ] {
            assert_eq!(percent_decode(&percent_encode(s)), s);
        }
        assert_eq!(percent_decode("a+b"), "a b");
    }

    #[test]
    fn parses_callback_query() {
        let p = parse_query("code=abc-123&state=xyz");
        assert_eq!(p[0], ("code".to_string(), "abc-123".to_string()));
        assert_eq!(p[1], ("state".to_string(), "xyz".to_string()));
    }

    /// 回调地址必须是本机回环，不能出现任何域名。
    #[test]
    fn redirect_uri_is_loopback_only() {
        for port in PORTS {
            let uri = format!("http://127.0.0.1:{}{}", port, CALLBACK_PATH);
            assert!(uri.starts_with("http://127.0.0.1:"));
            assert!(!uri.contains("sandbox"));
            assert!(!uri.contains(".cn"));
            assert!(!uri.contains(".com"));
        }
    }

    #[test]
    fn response_has_correct_content_length() {
        let html = page("标题", "说明");
        let bytes = response_bytes(&html);
        let head = String::from_utf8_lossy(&bytes);
        let len: usize = head
            .lines()
            .find_map(|l| l.strip_prefix("Content-Length: "))
            .and_then(|v| v.parse().ok())
            .expect("缺少 Content-Length");
        assert_eq!(len, html.as_bytes().len());
    }
}
