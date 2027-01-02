//! Native desktop account transport. Authentication tokens never enter the webview.
use reqwest::{Client, Method, Url, redirect::Policy};
use serde_json::{Value, json};
use std::time::Duration;
#[cfg(target_os = "linux")]
use std::{
    io::Write,
    process::{Command, Stdio},
};
use tokio::sync::Mutex;

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct Failure {
    pub status: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}
impl Failure {
    pub fn new(status: u16) -> Self {
        Self { status, code: None }
    }
}
type Result<T> = std::result::Result<T, Failure>;
#[derive(Default)]
struct Session {
    generation: u64,
    access: String,
    refresh: String,
    remember: bool,
}
static CURRENT: Mutex<Session> = Mutex::const_new(Session {
    generation: 0,
    access: String::new(),
    refresh: String::new(),
    remember: false,
});

fn origin(raw: &str) -> Result<String> {
    let url = Url::parse(raw).map_err(|_| Failure::new(400))?;
    if url.origin().ascii_serialization() != raw
        || !(url.scheme() == "https"
            || url.scheme() == "http" && url.host_str() == Some("127.0.0.1"))
    {
        return Err(Failure::new(400));
    }
    Ok(raw.to_owned())
}
fn build_origin() -> Option<&'static str> {
    option_env!("MOVIRUNE_ALPHA_ACCOUNT_ORIGIN").filter(|value| !value.is_empty())
}
fn effective_origin(runtime: Option<&str>, compiled: Option<&str>) -> Result<String> {
    let selected = runtime
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .or_else(|| compiled.map(str::to_owned))
        .ok_or(Failure::new(503))?;
    origin(&selected)
}
fn disabled(value: Option<&str>) -> bool {
    value.is_some_and(|value| {
        matches!(
            value.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes"
        )
    })
}
fn account_disabled() -> bool {
    disabled(std::env::var("MOVIRUNE_DISABLE_ACCOUNT").ok().as_deref())
}
fn configured() -> Result<String> {
    if account_disabled() {
        return Err(Failure::new(503));
    }
    effective_origin(
        std::env::var("MOVIRUNE_ACCOUNT_ORIGIN").ok().as_deref(),
        build_origin(),
    )
}
pub fn account_environment() -> &'static str {
    if account_disabled() {
        return "guest";
    }
    let runtime = std::env::var("MOVIRUNE_ACCOUNT_ORIGIN")
        .ok()
        .filter(|value| !value.is_empty());
    match (runtime.as_deref(), build_origin()) {
        (Some(value), Some(compiled)) if value == compiled => "alpha",
        (Some(value), _) if value.starts_with("http://127.0.0.1") => "development",
        (Some(_), _) => "custom",
        (None, Some(_)) => "alpha",
        (None, None) => "unconfigured",
    }
}
#[tauri::command]
pub fn account_origin() -> Result<String> {
    configured()
}
#[tauri::command]
pub fn account_environment_command() -> &'static str {
    account_environment()
}

fn valid_query(query: Option<&str>) -> bool {
    query.is_none_or(|value| {
        value.len() <= 120
            && !value.is_empty()
            && !value.contains("..")
            && value.bytes().all(|b| {
                b.is_ascii_alphanumeric()
                    || matches!(b, b'&' | b'=' | b'-' | b'_' | b'.' | b'%' | b'+' | b',')
            })
    })
}

fn collection_query(query: Option<&str>) -> bool {
    query.is_none_or(|value| {
        value.len() <= 32
            && value.strip_prefix("after=").is_some_and(|digits| {
                !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())
            })
    })
}

fn digits(value: &str) -> bool {
    !value.is_empty() && value.len() < 12 && value.bytes().all(|b| b.is_ascii_digit())
}

fn collection_item(value: &str) -> bool {
    let mut bytes = value.bytes();
    match bytes.next() {
        Some(first) if first.is_ascii_alphanumeric() => {}
        _ => return false,
    }
    value.len() <= 90
        && bytes.all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'.' | b'_' | b'-'))
}

fn valid_route(method: &str, path: &str) -> bool {
    let uuid = |s: &str| s.len() == 36 && s.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-');
    if path.len() > 220 {
        return false;
    }
    let (route, query) = match path.split_once('?') {
        Some((route, query)) => (route, Some(query)),
        None => (path, None),
    };
    if query.is_some_and(|value| value.contains('?')) {
        return false;
    }
    let parts: Vec<_> = route.split('/').collect();
    match (method, parts.as_slice()) {
        ("GET", ["me" | "sessions" | "profiles"])
        | ("POST", ["login" | "register" | "restore" | "logout" | "profiles"])
        | ("PUT", ["password"]) => query.is_none(),
        ("DELETE", ["account"]) => query.is_none(),
        ("DELETE", ["sessions" | "profiles", id])
        | ("PUT", ["sessions" | "profiles", id])
        | (
            "POST",
            [
                "profiles",
                id,
                "unlock" | "sync" | "community" | "discovery" | "parental" | "people",
            ],
        )
        | ("GET" | "POST", ["profiles", id, "providers"])
        | ("GET" | "PUT" | "DELETE", ["profiles", id, "addons", "tvmaze"])
        | ("POST", ["profiles", id, "addons", "tvmaze", "search"]) => uuid(id) && query.is_none(),
        (
            "GET",
            [
                "profiles",
                id,
                "home" | "recommendations" | "upcoming" | "calendar" | "notifications",
            ],
        )
        | ("GET", ["profiles", id, "discover", "collections"]) => uuid(id) && valid_query(query),
        ("GET", ["profiles", id, "recommendations", "feedback"]) => uuid(id) && query.is_none(),
        ("POST", ["profiles", id, "recommendations", "feedback"]) => uuid(id) && query.is_none(),
        ("POST", ["profiles", id, "nights"]) => uuid(id) && valid_query(query),
        ("GET" | "PUT", ["profiles", id, "notifications", "preferences"]) => {
            uuid(id) && query.is_none()
        }
        ("POST" | "DELETE", ["profiles", id, "activity"]) => uuid(id) && query.is_none(),
        ("GET", ["profiles", id, "activity", "summary"]) => uuid(id) && valid_query(query),
        ("GET" | "PUT", ["profiles", id, "activity", "preferences"]) => uuid(id) && query.is_none(),
        ("POST", ["profiles", id, "notifications", action]) => {
            uuid(id) && (*action == "read-all" || uuid(action)) && query.is_none()
        }
        ("GET", ["profiles", id, "franchise", collection]) => {
            uuid(id) && digits(collection) && valid_query(query)
        }
        ("GET", ["public", "franchise", collection]) => digits(collection) && valid_query(query),
        ("GET", ["connect", "devices"]) | ("POST", ["connect", "poll"]) => query.is_none(),
        ("PUT", ["connect", "settings" | "presence"]) => query.is_none(),
        ("POST", ["connect", "commands", id, "ack"]) => uuid(id) && query.is_none(),
        ("POST", ["connect", "handoffs" | "poll"]) => query.is_none(),
        ("POST", ["connect", "handoffs", "poll"]) => query.is_none(),
        ("GET", ["connect", "handoffs", id]) => uuid(id) && query.is_none(),
        (
            "POST",
            [
                "connect",
                "handoffs",
                id,
                "accept" | "reject" | "started" | "failed" | "cancel",
            ],
        ) => uuid(id) && query.is_none(),
        ("POST" | "DELETE", ["connect", "devices", id, "attach"]) => uuid(id) && query.is_none(),
        ("POST", ["connect", "devices", id, "commands"]) => uuid(id) && query.is_none(),
        ("GET", ["connect", "devices", id, "commands", command]) => {
            uuid(id) && uuid(command) && query.is_none()
        }
        ("POST", ["public", "discovery" | "person-search"]) => query.is_none(),
        ("POST", ["recovery", "start" | "complete"]) => query.is_none(),
        ("GET", ["public", "person", person]) => digits(person) && query.is_none(),
        ("GET", ["profiles", id, "person", person]) => {
            uuid(id) && digits(person) && query.is_none()
        }
        (
            "GET",
            [
                "profiles",
                id,
                "sync" | "continue" | "history" | "watchlist" | "preferences",
            ],
        ) => uuid(id) && collection_query(query),
        ("GET", ["households" | "invitations"]) | ("POST", ["households"]) => query.is_none(),
        ("POST", ["households", "join"]) => query.is_none(),
        ("GET" | "PUT" | "DELETE", ["households", id]) if uuid(id) => query.is_none(),
        ("POST", ["households", id, "leave" | "invites" | "movie-night"]) => {
            uuid(id) && query.is_none()
        }
        ("PUT" | "DELETE", ["households", id, "members", member]) => {
            uuid(id) && uuid(member) && query.is_none()
        }
        ("DELETE", ["households", id, "invites", invite]) => {
            uuid(id) && uuid(invite) && query.is_none()
        }
        ("POST", ["invitations", invite, "accept" | "decline"]) => uuid(invite) && query.is_none(),
        ("GET" | "POST", ["households", id, "collections"]) => uuid(id) && query.is_none(),
        ("GET" | "PUT" | "DELETE", ["households", id, "collections", collection]) => {
            uuid(id) && uuid(collection) && query.is_none()
        }
        (
            "POST",
            [
                "households",
                id,
                "collections",
                collection,
                "items" | "copy",
            ],
        ) => uuid(id) && uuid(collection) && query.is_none(),
        ("PUT", ["households", id, "collections", collection, "order"]) => {
            uuid(id) && uuid(collection) && query.is_none()
        }
        ("PUT" | "DELETE", ["households", id, "collections", collection, "items", item]) => {
            uuid(id) && uuid(collection) && collection_item(item) && query.is_none()
        }
        _ => false,
    }
}

fn token(v: &str) -> bool {
    v.len() == 43
        && v.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[cfg(target_os = "linux")]
// No shell, no secret in argv, no inherited terminal or diagnostic output.
async fn keyring(host: &str, action: &'static str, secret: Option<String>) -> Result<String> {
    let host = host.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let mut c = Command::new("/usr/bin/timeout");
        c.args(["-k", "1", "10", "/usr/bin/secret-tool", action]);
        if action == "store" {
            c.arg("--label=Movirune desktop session");
        }
        let mut child = c
            .args(["application", "org.movirune.desktop", "origin", &host])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| Failure::new(503))?;
        let mut input = child.stdin.take().ok_or(Failure::new(503))?;
        let wrote = secret.is_none_or(|s| input.write_all(s.as_bytes()).is_ok());
        drop(input);
        let output = child.wait_with_output().map_err(|_| Failure::new(503))?;
        if !wrote || !output.status.success() {
            if action == "lookup" && output.status.code() == Some(1) {
                let stderr = String::from_utf8_lossy(&output.stderr);
                if stderr.trim().is_empty() {
                    // No remembered credential exists on this device.
                    return Err(Failure::new(401));
                }
            }
            return Err(Failure::new(503));
        }
        let text = String::from_utf8(output.stdout).map_err(|_| Failure::new(503))?;
        if action == "lookup" && !token(text.trim()) {
            return Err(Failure::new(503));
        }
        Ok(text.trim().to_owned())
    })
    .await
    .map_err(|_| Failure::new(503))?
}

#[cfg(windows)]
#[path = "windows_credentials.rs"]
mod windows_credentials;
#[cfg(windows)]
use windows_credentials::keyring;

async fn send(
    client: &Client,
    host: &str,
    method: &str,
    path: &str,
    body: &Value,
    access: &str,
) -> Result<Value> {
    let mut req = client.request(
        Method::from_bytes(method.as_bytes()).map_err(|_| Failure::new(400))?,
        format!("{host}/v1/{path}"),
    );
    if !access.is_empty() {
        req = req.bearer_auth(access);
    }
    if !body.is_null() {
        req = req.json(body);
    }
    let mut res = req.send().await.map_err(|_| Failure::new(503))?;
    let status = res.status().as_u16();
    let success = res.status().is_success();
    let limit = if success { 2 * 1024 * 1024 } else { 16 * 1024 };
    let mut buf = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| Failure::new(503))? {
        if buf.len() + chunk.len() > limit {
            return Err(if success {
                Failure::new(502)
            } else {
                Failure::new(status)
            });
        }
        buf.extend_from_slice(&chunk);
    }
    if !success {
        let code = serde_json::from_slice::<Value>(&buf)
            .ok()
            .and_then(|value| value.get("error")?.as_str().map(str::to_owned))
            .filter(|code| !code.is_empty() && code.len() <= 120);
        return Err(Failure { status, code });
    }
    serde_json::from_slice(&buf).map_err(|_| Failure::new(502))
}
impl Session {
    async fn accept(&mut self, host: &str, pair: Value, remember: bool) -> Result<()> {
        let read = |k: &str| {
            pair[k]
                .as_str()
                .filter(|s| token(s))
                .map(str::to_owned)
                .ok_or(Failure::new(502))
        };
        let access = read("access")?;
        let refresh = read("refresh")?;
        if remember && keyring(host, "store", Some(refresh.clone())).await.is_err() {
            self.clear();
            return Err(Failure::new(507));
        }
        self.access = access;
        self.refresh = refresh;
        self.remember = remember;
        Ok(())
    }
    fn clear(&mut self) {
        *self = Session {
            generation: self.generation + 1,
            ..Default::default()
        }
    }
    async fn rotate(&mut self, client: &Client, host: &str) -> Result<()> {
        let pair = send(
            client,
            host,
            "POST",
            "refresh",
            &json!({"refresh":self.refresh}),
            "",
        )
        .await;
        match pair {
            Ok(pair) => self.accept(host, pair, self.remember).await,
            Err(e) => {
                if e.status == 401 {
                    if self.remember {
                        let _ = keyring(host, "clear", None).await;
                    }
                    self.clear();
                }
                Err(e)
            }
        }
    }
    async fn dispatch(
        &mut self,
        host: &str,
        method: &str,
        path: &str,
        body: Value,
        generation: u64,
        remember: bool,
    ) -> Result<Value> {
        if !valid_route(method, path) || body.to_string().len() > 320 * 1024 {
            return Err(Failure::new(400));
        }
        let client = Client::builder()
            .redirect(Policy::none())
            .no_proxy()
            .timeout(Duration::from_secs(10))
            .connect_timeout(Duration::from_secs(4))
            .build()
            .map_err(|_| Failure::new(503))?;
        if matches!(path, "register" | "login" | "restore") {
            if path == "restore" {
                let refresh = keyring(host, "lookup", None).await?;
                self.clear();
                self.refresh = refresh;
                self.remember = true;
                self.rotate(&client, host).await?;
            } else {
                let pair = send(&client, host, method, path, &body, "").await?;
                self.clear();
                self.accept(host, pair, remember).await?;
            }
            return Ok(json!({"generation":self.generation,"remembered":self.remember}));
        }
        if path == "public/discovery"
            || path == "public/person-search"
            || path.starts_with("public/person/")
        {
            return send(&client, host, method, path, &body, "").await;
        }
        if self.generation != generation || self.access.is_empty() {
            return Err(Failure::new(401));
        }
        let mut result = send(&client, host, method, path, &body, &self.access).await;
        if matches!(result, Err(ref failure) if failure.status == 401)
            && path != "password"
            && !path.ends_with("/unlock")
        {
            result = match self.rotate(&client, host).await {
                Ok(()) => send(&client, host, method, path, &body, &self.access).await,
                Err(e) => Err(e),
            };
        }
        if path == "logout" || path == "password" && result.is_ok() {
            let stored = self.remember;
            self.clear();
            if stored && keyring(host, "clear", None).await.is_err() {
                return Err(Failure::new(507));
            }
        }
        result
    }
}
#[tauri::command]
pub async fn account_request(
    method: String,
    path: String,
    body: Value,
    generation: u64,
    remember: bool,
) -> Result<Value> {
    let host = configured()?;
    CURRENT
        .lock()
        .await
        .dispatch(&host, &method, &path, body, generation, remember)
        .await
}

#[test]
fn guest_override_flag_is_explicit() {
    for value in ["1", "true", "TRUE", "yes", " yes "] {
        assert!(disabled(Some(value)), "{value}");
    }
    for value in [
        None,
        Some(""),
        Some("0"),
        Some("false"),
        Some("no"),
        Some("random"),
    ] {
        assert!(!disabled(value), "{value:?}");
    }
}

#[test]
fn effective_origin_prefers_runtime_and_validates_compiled() {
    assert_eq!(
        effective_origin(
            Some("http://127.0.0.1:18181"),
            Some("https://movirune-server.sidalikharef.cc")
        )
        .unwrap(),
        "http://127.0.0.1:18181"
    );
    assert_eq!(
        effective_origin(None, Some("https://movirune-server.sidalikharef.cc")).unwrap(),
        "https://movirune-server.sidalikharef.cc"
    );
    assert!(effective_origin(Some("http://example.org"), None).is_err());
    assert!(effective_origin(None, Some("http://example.org")).is_err());
    assert_eq!(effective_origin(None, None), Err(Failure::new(503)));
}

#[test]
fn failure_serialization_preserves_provider_error_codes() {
    assert_eq!(
        serde_json::to_value(Failure {
            status: 502,
            code: Some("manifest_unreachable".into())
        })
        .unwrap(),
        json!({"status": 502, "code": "manifest_unreachable"})
    );
    assert_eq!(
        serde_json::to_value(Failure::new(503)).unwrap(),
        json!({"status": 503})
    );
}

#[test]
fn contract_manifest_routes_match_native_allowlist() {
    let routes: Vec<serde_json::Value> =
        serde_json::from_str(include_str!("../../../../contracts/api-routes.json")).unwrap();
    assert!(!routes.is_empty());
    for route in routes {
        let method = route["method"].as_str().unwrap();
        let path = route["nativeExample"].as_str().unwrap();
        let expected = route["native"].as_bool().unwrap();
        assert_eq!(
            valid_route(method, path),
            expected,
            "native allowlist mismatch for {method} {path}"
        );
    }
    assert!(valid_route("POST", "restore"));
}

#[test]
fn boundaries() {
    for value in [
        "http://example.org",
        "http://127.0.0.1:18181/path",
        "https://a@host",
        "https://host?x",
        "file:///tmp/a",
    ] {
        assert!(origin(value).is_err())
    }
    assert!(origin("http://127.0.0.1:18181").is_ok());
    for p in [
        "../login",
        "refresh",
        "//example.org",
        "profiles/../sync",
        "login?x",
        "restore#",
    ] {
        assert!(!valid_route("POST", p))
    }
    assert!(!token("not a credential"));
    let profile = "12345678-1234-1234-1234-123456789abc";
    assert!(valid_route(
        "POST",
        &format!("profiles/{profile}/community")
    ));
    assert!(valid_route("GET", &format!("profiles/{profile}/providers")));
    assert!(valid_route(
        "POST",
        &format!("profiles/{profile}/nights?language=en&locale=en")
    ));
    assert!(valid_route(
        "GET",
        &format!("profiles/{profile}/home?language=en&locale=en")
    ));
    assert!(valid_route(
        "GET",
        &format!("profiles/{profile}/home?shelf=recommended-for-you&language=en&locale=en")
    ));
    assert!(valid_route(
        "GET",
        &format!("profiles/{profile}/recommendations?cursor=0&language=en")
    ));
    assert!(valid_route(
        "POST",
        &format!("profiles/{profile}/recommendations/feedback")
    ));
    assert!(valid_route(
        "GET",
        &format!("profiles/{profile}/discover/collections?locale=fr")
    ));
    assert!(valid_route(
        "GET",
        &format!("profiles/{profile}/upcoming?language=en")
    ));
    assert!(valid_route(
        "GET",
        &format!("profiles/{profile}/calendar?from=2027-01-01&to=2027-01-31")
    ));
    assert!(valid_route(
        "GET",
        &format!("profiles/{profile}/notifications?language=en")
    ));
    assert!(valid_route(
        "GET",
        &format!("profiles/{profile}/notifications/preferences")
    ));
    assert!(valid_route(
        "PUT",
        &format!("profiles/{profile}/notifications/preferences")
    ));
    assert!(valid_route(
        "POST",
        &format!("profiles/{profile}/notifications/read-all")
    ));
    assert!(valid_route(
        "POST",
        &format!("profiles/{profile}/notifications/12345678-1234-1234-1234-123456789abc")
    ));
    assert!(!valid_route(
        "POST",
        &format!("profiles/{profile}/notifications/bad")
    ));
    assert!(valid_route("POST", &format!("profiles/{profile}/people")));
    assert!(valid_route("DELETE", "account"));
    assert!(!valid_route("DELETE", "account?x"));
    assert!(!valid_route("GET", "account"));
    assert!(valid_route(
        "GET",
        &format!("profiles/{profile}/franchise/10?language=en")
    ));
    assert!(valid_route("GET", "public/franchise/10?language=en"));
    assert!(valid_route(
        "GET",
        &format!("profiles/{profile}/continue?after=12")
    ));
    assert!(!valid_route(
        "GET",
        &format!("profiles/{profile}/home?../secret")
    ));
    assert!(!valid_route(
        "GET",
        &format!("profiles/{profile}/franchise/../x")
    ));
    assert!(!valid_route(
        "POST",
        &format!("profiles/{profile}/nights?language=en&x=..")
    ));
    assert!(!valid_route(
        "GET",
        &format!("profiles/{profile}/notifications/12345678-1234-1234-1234-123456789abc")
    ));
}

#[test]
#[ignore = "requires a disposable loopback API"]
fn real_rotation() {
    let host = origin(&std::env::var("MOVIRUNE_TEST_API").unwrap()).unwrap();
    assert!(host.starts_with("http://127.0.0.1:"));
    tauri::async_runtime::block_on(async {
        let err_status = |result: Result<Value>| result.unwrap_err().status;
        let mut session = Session::default();
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let data = json!({"email":format!("alpha{nonce}@example.org"),"password":format!("Test!{nonce}"),"device":"Native test","name":"Native test","acceptTerms":true});
        let mut wrong = data.clone();
        wrong["password"] = json!("An-invalid-password");
        let auth = session
            .dispatch(&host, "POST", "register", data.clone(), 0, false)
            .await
            .unwrap();
        assert!(auth.get("access").is_none() && auth.get("refresh").is_none());
        let mut invalid = Session::default();
        assert_eq!(
            err_status(
                invalid
                    .dispatch(&host, "POST", "login", wrong, 0, false)
                    .await
            ),
            401
        );
        assert!(invalid.access.is_empty());
        let g = session.generation;
        let original = session.refresh.clone();
        session.access = "expired".into();
        let account = session
            .dispatch(&host, "GET", "me", Value::Null, g, false)
            .await
            .unwrap();
        assert!(account["account"].is_string());
        assert!(original != session.refresh);
        let profile = session
            .dispatch(
                &host,
                "POST",
                "profiles",
                json!({"name":"Alice","avatar":"orbit","maxAge":18,"pin":"4567"}),
                g,
                false,
            )
            .await
            .unwrap();
        let root = format!("profiles/{}", profile["id"].as_str().unwrap());
        let sync = format!("{root}/sync?after=0");
        assert_eq!(
            err_status(
                session
                    .dispatch(&host, "GET", &sync, Value::Null, g, false)
                    .await
            ),
            403
        );
        session
            .dispatch(
                &host,
                "POST",
                &format!("{root}/unlock"),
                json!({"pin":"4567"}),
                g,
                false,
            )
            .await
            .unwrap();
        session
            .dispatch(&host, "GET", &sync, Value::Null, g, false)
            .await
            .unwrap();
        let failure = session
            .dispatch(
                &host,
                "POST",
                &format!("{root}/community"),
                json!({"action":"preview","url":"https://localhost/manifest.json"}),
                g,
                false,
            )
            .await
            .unwrap_err();
        assert_eq!(failure.status, 422);
        assert_eq!(failure.code.as_deref(), Some("invalid_manifest_url"));
        session
            .dispatch(&host, "POST", "logout", json!({}), g, false)
            .await
            .unwrap();
        assert!(session.access.is_empty() && session.refresh.is_empty());
        session
            .dispatch(&host, "POST", "login", data.clone(), 0, false)
            .await
            .unwrap();
        assert_eq!(
            err_status(
                session
                    .dispatch(&host, "GET", "me", Value::Null, g, false)
                    .await
            ),
            401
        );
        let next = session.generation;
        assert_eq!(
            err_status(
                session
                    .dispatch(&host, "GET", &sync, Value::Null, next, false)
                    .await
            ),
            403
        );
        let me = session
            .dispatch(&host, "GET", "me", Value::Null, next, false)
            .await
            .unwrap();
        let mut second = Session::default();
        second
            .dispatch(&host, "POST", "login", data, 0, false)
            .await
            .unwrap();
        let revoke = format!("sessions/{}", me["session"].as_str().unwrap());
        second
            .dispatch(
                &host,
                "DELETE",
                &revoke,
                Value::Null,
                second.generation,
                false,
            )
            .await
            .unwrap();
        assert_eq!(
            err_status(
                session
                    .dispatch(&host, "GET", "me", Value::Null, next, false)
                    .await
            ),
            401
        );
        assert!(session.access.is_empty() && session.refresh.is_empty());
        assert_eq!(
            err_status(
                second
                    .dispatch(
                        "http://127.0.0.1:0",
                        "GET",
                        "me",
                        Value::Null,
                        second.generation,
                        false
                    )
                    .await
            ),
            503
        );
    });
}
#[test]
#[ignore = "only in a disposable D-Bus session with an isolated Secret Service"]
fn remembered_session() {
    assert_eq!(
        std::env::var("MOVIRUNE_ISOLATED_KEYRING").as_deref(),
        Ok("1")
    );
    let host = origin(&std::env::var("MOVIRUNE_TEST_API").unwrap()).unwrap();
    assert!(host.starts_with("http://127.0.0.1:"));
    tauri::async_runtime::block_on(async {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let data = json!({"email":format!("key{nonce}@example.org"),"password":format!("Test!{nonce}"),"device":"Keyring test","name":"Keyring test","acceptTerms":true});
        let mut first = Session::default();
        first
            .dispatch(&host, "POST", "register", data, 0, true)
            .await
            .unwrap();
        let old = first.refresh.clone();
        drop(first);
        let mut restored = Session::default();
        restored
            .dispatch(&host, "POST", "restore", Value::Null, 0, true)
            .await
            .unwrap();
        assert!(old != restored.refresh);
        assert!(keyring(&host, "lookup", None).await.unwrap() == restored.refresh);
        let generation = restored.generation;
        restored
            .dispatch(&host, "GET", "me", Value::Null, generation, false)
            .await
            .unwrap();
        restored
            .dispatch(&host, "POST", "logout", json!({}), generation, false)
            .await
            .unwrap();
        assert!(keyring(&host, "lookup", None).await.is_err());
    });
}
#[test]
#[ignore = "requires explicitly unavailable Secret Service"]
fn keyring_unavailable() {
    assert_eq!(
        std::env::var("DBUS_SESSION_BUS_ADDRESS").as_deref(),
        Ok("unix:path=/dev/null")
    );
    tauri::async_runtime::block_on(async {
        let mut session = Session::default();
        assert_eq!(
            session
                .accept(
                    "http://127.0.0.1:0",
                    json!({"access":"x".repeat(43),"refresh":"y".repeat(43)}),
                    true
                )
                .await,
            Err(Failure::new(507))
        );
        assert!(session.access.is_empty() && session.refresh.is_empty());
    });
}
