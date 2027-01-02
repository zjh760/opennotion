//! 凭证存储与 OAuth。
//!
//! 存两样东西：Integration Token（手填）与 OAuth 的 access/refresh token。
//!
//! 规则（见 docs/DESIGN.md §7.1）：
//! - 明文永远不落前端、不落配置文件、不进日志
//! - 存进操作系统钥匙串：Windows Credential Manager / macOS Keychain / Linux Secret Service
//! - Integration Token 不会过期；OAuth 的 access token 会，靠 refresh token 续

pub mod oauth;

use std::sync::Mutex;

#[derive(Debug, thiserror::Error)]
pub enum AuthError {
    #[error("无法访问系统钥匙串：{0}")]
    Keyring(String),
    #[error("还没有保存过 token")]
    NotConfigured,
}

/// 抽象出来是为了在没有钥匙串的环境（CI、服务端）里换成内存实现。
pub trait TokenStore: Send + Sync {
    fn save(&self, token: &str) -> Result<(), AuthError>;
    fn load(&self) -> Result<Option<String>, AuthError>;
    fn clear(&self) -> Result<(), AuthError>;
}

pub struct KeyringStore {
    service: String,
    account: String,
}

impl KeyringStore {
    pub fn new(service: impl Into<String>, account: impl Into<String>) -> Self {
        Self {
            service: service.into(),
            account: account.into(),
        }
    }

    /// 产品默认入口
    pub fn opennotion() -> Self {
        Self::new("opennotion", "notion-integration-token")
    }

    /// AI 的接口地址、模型名和密钥。
    ///
    /// 非机密字段也放这里，是为了避免另外发明一套配置文件位置；
    /// 代价是读它要走一次钥匙串访问。
    pub fn ai_config() -> Self {
        Self::new("opennotion", "ai-config")
    }

    fn entry(&self) -> Result<keyring::Entry, AuthError> {
        keyring::Entry::new(&self.service, &self.account)
            .map_err(|e| AuthError::Keyring(e.to_string()))
    }
}

impl TokenStore for KeyringStore {
    fn save(&self, token: &str) -> Result<(), AuthError> {
        self.entry()?
            .set_password(token)
            .map_err(|e| AuthError::Keyring(e.to_string()))
    }

    fn load(&self) -> Result<Option<String>, AuthError> {
        match self.entry()?.get_password() {
            Ok(p) => Ok(Some(p)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(AuthError::Keyring(e.to_string())),
        }
    }

    fn clear(&self) -> Result<(), AuthError> {
        match self.entry()?.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(AuthError::Keyring(e.to_string())),
        }
    }
}

/// 测试和无钥匙串环境用。进程退出即丢。
#[derive(Default)]
pub struct MemoryStore {
    token: Mutex<Option<String>>,
}

impl TokenStore for MemoryStore {
    fn save(&self, token: &str) -> Result<(), AuthError> {
        *self.token.lock().unwrap() = Some(token.to_string());
        Ok(())
    }

    fn load(&self) -> Result<Option<String>, AuthError> {
        Ok(self.token.lock().unwrap().clone())
    }

    fn clear(&self) -> Result<(), AuthError> {
        *self.token.lock().unwrap() = None;
        Ok(())
    }
}

/// Notion 的 integration token 是长串不透明字符串，历史上以 `secret_` 开头。
/// 这里只做最基本的形状检查，避免用户把整行 "secret_xxx=yyy" 粘进来。
pub fn looks_like_token(raw: &str) -> bool {
    let t = raw.trim();
    t.len() >= 20
        && !t.contains(char::is_whitespace)
        && !t.contains('=')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_store_roundtrip() {
        let s = MemoryStore::default();
        assert!(s.load().unwrap().is_none());
        s.save("secret_abcdefghijklmnopqrstuvwxyz").unwrap();
        assert_eq!(
            s.load().unwrap().as_deref(),
            Some("secret_abcdefghijklmnopqrstuvwxyz")
        );
        s.clear().unwrap();
        assert!(s.load().unwrap().is_none());
    }

    #[test]
    fn rejects_obviously_wrong_input() {
        assert!(!looks_like_token(""));
        assert!(!looks_like_token("secret_short"));
        assert!(!looks_like_token("NOTION_TOKEN=secret_abcdefghijklmnopqrstuvwxyz"));
        assert!(!looks_like_token("secret_abc defghijklmnopqrstuvwxyz"));
        assert!(looks_like_token("secret_abcdefghijklmnopqrstuvwxyz"));
        assert!(looks_like_token("  ntn_abcdefghijklmnopqrstuvwxyz  "));
    }
}
