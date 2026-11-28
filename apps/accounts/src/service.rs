//! Target-neutral HTTP account service implementing all `/api/account/` routes (`T-509`, `ADR 0060`).
//!
//! spec: docs/specs/networking/accounts.md#routes

use botzin_account::{
    ErrorResponse, HealthResponse, LoginRequest, LoginResponse, PatchProfileRequest,
    PatchProfileResponse, ProfileResponse, RateLimitResponse, RegisterRequest, RegisterResponse,
    SessionResponse, decode_client_key, is_device_only_field, validate_field_name,
    validate_field_value, validate_profile_fields, validate_username,
};
use serde::Serialize;

use crate::crypto::{
    CURRENT_KDF_VERSION, USER_SALT_LEN, constant_time_eq, hash_client_key, sha256,
    verify_client_key,
};
use crate::session::{
    ID_RANDOM_LEN, SESSION_EXPIRY_SECS, SESSION_REFRESH_INTERVAL_SECS, SESSION_SECRET_LEN,
    encode_base32_id, extract_session_cookie, format_clear_session_cookie, format_session_cookie,
    generate_session_token, parse_session_token,
};
use crate::store::{
    AccountRow, CreateAccountInput, SessionRow, SqlAccountStore, SqlExecutor, StoreError,
    ThrottleRow,
};

/// Number of consecutive failed logins before a username is locked out.
pub const MAX_FAILED_LOGINS: i64 = 5;

/// Duration in seconds of the per-username login lockout after [`MAX_FAILED_LOGINS`] failures.
pub const LOGIN_LOCKOUT_SECS: i64 = 60;

/// Clock abstraction so session expiry, hourly refresh, and throttle windows are deterministically testable.
pub trait Clock {
    /// Returns the current wall-clock time in unix seconds.
    fn now_unix(&self) -> i64;
}

/// Cryptographic randomness abstraction for salts, account ids, and session tokens.
pub trait Entropy {
    /// Fills `dst` with cryptographically secure random bytes.
    ///
    /// # Errors
    /// Returns an error message when the platform CSPRNG is unavailable.
    fn fill_bytes(&self, dst: &mut [u8]) -> Result<(), String>;
}

/// Native OS CSPRNG backed by `getrandom`.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Debug, Default, Clone, Copy)]
pub struct SystemEntropy;

#[cfg(not(target_arch = "wasm32"))]
impl Entropy for SystemEntropy {
    fn fill_bytes(&self, dst: &mut [u8]) -> Result<(), String> {
        getrandom::fill(dst).map_err(|e| e.to_string())
    }
}

/// Framework-agnostic HTTP request passed into [`AccountService::handle`].
#[derive(Debug, Clone)]
pub struct HttpRequest {
    /// Uppercase HTTP method (`GET`, `POST`, `PATCH`, ...).
    pub method: String,
    /// Request URL pathname (e.g. `/api/account/login`).
    pub path: String,
    /// Scheme + host (+ optional port) of the request itself (e.g. `https://botzin.example`).
    pub request_origin: String,
    /// Value of the `Origin` header, if present.
    pub origin: Option<String>,
    /// Value of the `Sec-Fetch-Site` header, if present.
    pub sec_fetch_site: Option<String>,
    /// Raw `Cookie` header value, if present.
    pub cookie: Option<String>,
    /// Raw UTF-8 request body bytes.
    pub body: Vec<u8>,
}

/// Framework-agnostic HTTP response returned by [`AccountService::handle`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpResponse {
    /// HTTP status code.
    pub status: u16,
    /// Response headers (`(name, value)` pairs).
    pub headers: Vec<(String, String)>,
    /// Response body bytes (JSON or empty for `204`).
    pub body: Vec<u8>,
}

impl HttpResponse {
    /// Builds a JSON response with `Content-Type: application/json; charset=utf-8`.
    fn json<T: Serialize>(status: u16, value: &T) -> Self {
        let body =
            serde_json::to_vec(value).unwrap_or_else(|_| b"{\"error\":\"encode_error\"}".to_vec());
        Self {
            status,
            headers: vec![(
                "Content-Type".to_owned(),
                "application/json; charset=utf-8".to_owned(),
            )],
            body,
        }
    }

    /// Builds a `{ "error": "<code>" }` JSON error response.
    fn error(status: u16, code: &str) -> Self {
        Self::json(
            status,
            &ErrorResponse {
                error: code.to_owned(),
            },
        )
    }

    /// Appends one response header.
    fn with_header(mut self, name: &str, value: String) -> Self {
        self.headers.push((name.to_owned(), value));
        self
    }
}

/// Result of authenticating a request's `botzin_session` cookie.
struct AuthenticatedSession {
    /// Authenticated account row.
    account: AccountRow,
    /// Session id.
    session_id: String,
}

/// Optional-account HTTP service over a swappable [`SqlExecutor`] (`INV-DATA-002`).
// spec: docs/specs/networking/accounts.md#routes
pub struct AccountService<E, C, R> {
    /// SQL-backed account store.
    store: SqlAccountStore<E>,
    /// Server-side HMAC pepper.
    pepper: Vec<u8>,
    /// Wall clock.
    clock: C,
    /// Cryptographic RNG.
    entropy: R,
}

impl<E: SqlExecutor, C: Clock, R: Entropy> AccountService<E, C, R> {
    /// Creates a new account service.
    #[must_use]
    pub const fn new(store: SqlAccountStore<E>, pepper: Vec<u8>, clock: C, entropy: R) -> Self {
        Self {
            store,
            pepper,
            clock,
            entropy,
        }
    }

    /// Borrows the underlying store.
    #[must_use]
    pub const fn store(&self) -> &SqlAccountStore<E> {
        &self.store
    }

    /// Dispatches one HTTP request under `/api/account/`.
    // spec: docs/specs/networking/accounts.md#routes
    pub async fn handle(&self, req: &HttpRequest) -> HttpResponse {
        if !matches!(req.method.as_str(), "GET" | "HEAD") && !is_same_origin(req) {
            return HttpResponse::error(403, "csrf_rejected");
        }

        match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/api/account/health") => HttpResponse::json(200, &HealthResponse { ok: true }),
            ("GET", "/api/account/session") => self.handle_session(req).await,
            ("POST", "/api/account/register") => self.handle_register(req).await,
            ("POST", "/api/account/login") => self.handle_login(req).await,
            ("POST", "/api/account/logout") => self.handle_logout(req).await,
            ("GET", "/api/account/profile") => self.handle_get_profile(req).await,
            ("PATCH", "/api/account/profile") => self.handle_patch_profile(req).await,
            _ => HttpResponse::error(404, "not_found"),
        }
    }

    /// `GET /api/account/session`: returns `{ "username" }` or `401`.
    // spec: docs/specs/networking/accounts.md#routes
    async fn handle_session(&self, req: &HttpRequest) -> HttpResponse {
        let Some(auth) = self.authenticate(req).await else {
            return HttpResponse::error(401, "unauthorized");
        };
        HttpResponse::json(
            200,
            &SessionResponse {
                username: auth.account.username_display,
            },
        )
    }

    /// `POST /api/account/register`: creates an account, uploads initial fields, starts a session.
    // spec: docs/specs/networking/accounts.md#routes
    async fn handle_register(&self, req: &HttpRequest) -> HttpResponse {
        let Ok(payload) = serde_json::from_slice::<RegisterRequest>(&req.body) else {
            return HttpResponse::error(400, "invalid_json");
        };
        let Ok(validated_user) = validate_username(&payload.username) else {
            return HttpResponse::error(400, "invalid_username");
        };
        let Ok(client_key) = decode_client_key(&payload.key) else {
            return HttpResponse::error(400, "invalid_key");
        };
        if validate_profile_fields(&payload.fields).is_err() {
            return HttpResponse::error(400, "invalid_fields");
        }

        let mut account_id_bytes = [0u8; ID_RANDOM_LEN];
        let mut user_salt = [0u8; USER_SALT_LEN];
        let mut session_id_bytes = [0u8; ID_RANDOM_LEN];
        let mut session_secret_bytes = [0u8; SESSION_SECRET_LEN];
        if self.entropy.fill_bytes(&mut account_id_bytes).is_err()
            || self.entropy.fill_bytes(&mut user_salt).is_err()
            || self.entropy.fill_bytes(&mut session_id_bytes).is_err()
            || self.entropy.fill_bytes(&mut session_secret_bytes).is_err()
        {
            return HttpResponse::error(500, "entropy_error");
        }

        let now = self.clock.now_unix();
        let account_id = encode_base32_id(&account_id_bytes);
        let password_hash = hash_client_key(&self.pepper, &user_salt, &client_key);
        let initial_revision: i64 = i64::from(!payload.fields.is_empty());
        let account = AccountRow {
            id: account_id.clone(),
            username_canonical: validated_user.canonical,
            username_display: validated_user.display.clone(),
            password_salt: user_salt,
            password_hash,
            kdf_version: CURRENT_KDF_VERSION,
            profile_revision: initial_revision,
            created_at: now,
        };
        let generated = generate_session_token(&session_id_bytes, &session_secret_bytes);
        let session = SessionRow {
            id: generated.id,
            account_id,
            secret_hash: generated.secret_hash,
            last_verified_at: now,
            created_at: now,
        };

        match self
            .store
            .create_account_with_session(CreateAccountInput {
                account: &account,
                fields: &payload.fields,
                session: &session,
                now,
            })
            .await
        {
            Ok(()) => {
                let revision = u64::try_from(initial_revision).unwrap_or(0);
                HttpResponse::json(
                    201,
                    &RegisterResponse {
                        username: validated_user.display,
                        revision,
                    },
                )
                .with_header(
                    "Set-Cookie",
                    format_session_cookie(&generated.token, payload.remember),
                )
            }
            Err(StoreError::UniqueViolation) => HttpResponse::error(409, "username_taken"),
            Err(_) => HttpResponse::error(500, "internal_error"),
        }
    }

    /// `POST /api/account/login`: verifies credentials with per-username throttle and issues a session.
    // spec: docs/specs/networking/accounts.md#routes
    async fn handle_login(&self, req: &HttpRequest) -> HttpResponse {
        let Ok(payload) = serde_json::from_slice::<LoginRequest>(&req.body) else {
            return HttpResponse::error(400, "invalid_json");
        };
        let Ok(validated_user) = validate_username(&payload.username) else {
            return HttpResponse::error(401, "invalid_credentials");
        };
        let Ok(client_key) = decode_client_key(&payload.key) else {
            return HttpResponse::error(401, "invalid_credentials");
        };

        let now = self.clock.now_unix();
        let Ok(existing_throttle) = self
            .store
            .get_login_throttle(&validated_user.canonical)
            .await
        else {
            return HttpResponse::error(500, "internal_error");
        };

        if let Some(throttle) = &existing_throttle
            && throttle.locked_until > now
        {
            let retry_after = u64::try_from(throttle.locked_until.saturating_sub(now)).unwrap_or(1);
            return HttpResponse::json(
                429,
                &RateLimitResponse {
                    error: "rate_limited".to_owned(),
                    retry_after,
                },
            )
            .with_header("Retry-After", retry_after.to_string());
        }

        let Ok(account) = self
            .store
            .find_account_by_canonical(&validated_user.canonical)
            .await
        else {
            return HttpResponse::error(500, "internal_error");
        };

        let valid = if let Some(acc) = &account {
            verify_client_key(
                &self.pepper,
                &acc.password_salt,
                &client_key,
                &acc.password_hash,
            )
        } else {
            // Run a dummy HMAC to keep work uniform for unknown usernames.
            let dummy_salt = [0u8; USER_SALT_LEN];
            let dummy_hash = [0u8; 32];
            let _ = verify_client_key(&self.pepper, &dummy_salt, &client_key, &dummy_hash);
            false
        };

        let Some(account) = account.filter(|_| valid) else {
            self.record_failed_login(&validated_user.canonical, existing_throttle.as_ref(), now)
                .await;
            return HttpResponse::error(401, "invalid_credentials");
        };

        if existing_throttle.is_some() {
            let _ = self
                .store
                .clear_login_throttle(&validated_user.canonical)
                .await;
        }

        self.issue_login_response(&account, payload.remember, now)
            .await
    }

    /// Increments the failed-login counter for `username_canonical`, locking for 60 s at 5 failures.
    async fn record_failed_login(
        &self,
        username_canonical: &str,
        existing: Option<&ThrottleRow>,
        now: i64,
    ) {
        let prev_attempts = existing
            .filter(|t| t.locked_until <= now && t.failed_attempts < MAX_FAILED_LOGINS)
            .map_or(0, |t| t.failed_attempts);
        let next_attempts = prev_attempts.saturating_add(1);
        let locked_until = if next_attempts >= MAX_FAILED_LOGINS {
            now.saturating_add(LOGIN_LOCKOUT_SECS)
        } else {
            0
        };
        let _ = self
            .store
            .set_login_throttle(&ThrottleRow {
                username_canonical: username_canonical.to_owned(),
                failed_attempts: next_attempts,
                locked_until,
                updated_at: now,
            })
            .await;
    }

    /// Creates a new session and returns the `200 OK` login response with profile fields and cookie.
    async fn issue_login_response(
        &self,
        account: &AccountRow,
        remember: bool,
        now: i64,
    ) -> HttpResponse {
        let mut session_id_bytes = [0u8; ID_RANDOM_LEN];
        let mut session_secret_bytes = [0u8; SESSION_SECRET_LEN];
        if self.entropy.fill_bytes(&mut session_id_bytes).is_err()
            || self.entropy.fill_bytes(&mut session_secret_bytes).is_err()
        {
            return HttpResponse::error(500, "entropy_error");
        }
        let generated = generate_session_token(&session_id_bytes, &session_secret_bytes);
        let session = SessionRow {
            id: generated.id,
            account_id: account.id.clone(),
            secret_hash: generated.secret_hash,
            last_verified_at: now,
            created_at: now,
        };
        if self.store.create_session(&session).await.is_err() {
            return HttpResponse::error(500, "internal_error");
        }
        let Ok(fields) = self.store.get_profile_fields(&account.id).await else {
            return HttpResponse::error(500, "internal_error");
        };
        let revision = u64::try_from(account.profile_revision).unwrap_or(0);
        HttpResponse::json(
            200,
            &LoginResponse {
                username: account.username_display.clone(),
                fields,
                revision,
            },
        )
        .with_header(
            "Set-Cookie",
            format_session_cookie(&generated.token, remember),
        )
    }

    /// `POST /api/account/logout`: deletes the active session (if any) and clears the cookie.
    // spec: docs/specs/networking/accounts.md#routes
    async fn handle_logout(&self, req: &HttpRequest) -> HttpResponse {
        if let Some(auth) = self.authenticate(req).await {
            let _ = self.store.delete_session(&auth.session_id).await;
        }
        HttpResponse {
            status: 204,
            headers: vec![(
                "Set-Cookie".to_owned(),
                format_clear_session_cookie().to_owned(),
            )],
            body: Vec::new(),
        }
    }

    /// `GET /api/account/profile`: returns all synced profile fields and the current revision.
    // spec: docs/specs/networking/accounts.md#routes
    async fn handle_get_profile(&self, req: &HttpRequest) -> HttpResponse {
        let Some(auth) = self.authenticate(req).await else {
            return HttpResponse::error(401, "unauthorized");
        };
        let Ok(fields) = self.store.get_profile_fields(&auth.account.id).await else {
            return HttpResponse::error(500, "internal_error");
        };
        let revision = u64::try_from(auth.account.profile_revision).unwrap_or(0);
        HttpResponse::json(200, &ProfileResponse { fields, revision })
    }

    /// `PATCH /api/account/profile`: applies field sets and removals, enforcing profile limits.
    // spec: docs/specs/networking/accounts.md#routes
    async fn handle_patch_profile(&self, req: &HttpRequest) -> HttpResponse {
        let Some(auth) = self.authenticate(req).await else {
            return HttpResponse::error(401, "unauthorized");
        };
        let Ok(patch) = serde_json::from_slice::<PatchProfileRequest>(&req.body) else {
            return HttpResponse::error(400, "invalid_json");
        };

        // Validate every incoming field name and value before touching storage.
        for name in &patch.remove {
            if validate_field_name(name).is_err() || is_device_only_field(name) {
                return HttpResponse::error(400, "invalid_fields");
            }
        }
        for (name, value) in &patch.set {
            if validate_field_name(name).is_err()
                || is_device_only_field(name)
                || validate_field_value(value).is_err()
            {
                return HttpResponse::error(400, "invalid_fields");
            }
        }

        let Ok(mut merged) = self.store.get_profile_fields(&auth.account.id).await else {
            return HttpResponse::error(500, "internal_error");
        };
        for name in &patch.remove {
            let _ = merged.remove(name);
        }
        for (name, value) in &patch.set {
            let _ = merged.insert(name.clone(), value.clone());
        }
        if validate_profile_fields(&merged).is_err() {
            return HttpResponse::error(400, "profile_limit_exceeded");
        }

        let next_revision = auth.account.profile_revision.saturating_add(1);
        let now = self.clock.now_unix();
        if self
            .store
            .apply_profile_patch(
                &auth.account.id,
                &patch.set,
                &patch.remove,
                next_revision,
                now,
            )
            .await
            .is_err()
        {
            return HttpResponse::error(500, "internal_error");
        }

        let revision = u64::try_from(next_revision).unwrap_or(0);
        HttpResponse::json(200, &PatchProfileResponse { revision })
    }

    /// Validates the `botzin_session` cookie using Lucia's constant-time hash check, 30-day
    /// inactivity expiry, and 1-hour refresh throttle.
    // spec: docs/specs/networking/accounts.md#sessions
    async fn authenticate(&self, req: &HttpRequest) -> Option<AuthenticatedSession> {
        let cookie_header = req.cookie.as_deref()?;
        let raw_token = extract_session_cookie(cookie_header)?;
        let parsed = parse_session_token(raw_token)?;
        let session = self.store.find_session(&parsed.id).await.ok()??;
        let now = self.clock.now_unix();
        if now.saturating_sub(session.last_verified_at) >= SESSION_EXPIRY_SECS {
            let _ = self.store.delete_session(&session.id).await;
            return None;
        }
        let presented_hash = sha256(&parsed.secret);
        if !constant_time_eq(&presented_hash, &session.secret_hash) {
            return None;
        }

        // The server's inactivity expiry decides; the cookie is never rewritten here, so a remembered session keeps
        // its long Max-Age and a tab-only one stays tab-only.
        if now.saturating_sub(session.last_verified_at) >= SESSION_REFRESH_INTERVAL_SECS {
            let _ = self.store.touch_session(&session.id, now).await;
        }

        let account = self
            .store
            .find_account_by_id(&session.account_id)
            .await
            .ok()??;
        Some(AuthenticatedSession {
            account,
            session_id: session.id,
        })
    }
}

/// Checks same-origin CSRF protection for non-GET requests (`Origin` or `Sec-Fetch-Site`).
// spec: docs/specs/networking/accounts.md#sessions
fn is_same_origin(req: &HttpRequest) -> bool {
    match (&req.origin, &req.sec_fetch_site) {
        (Some(origin), Some(sfs)) => origin == &req.request_origin && sfs == "same-origin",
        (Some(origin), None) => origin == &req.request_origin,
        (None, Some(sfs)) => sfs == "same-origin",
        (None, None) => false,
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use std::cell::Cell;
    use std::collections::BTreeMap;
    use std::path::Path;

    use botzin_account::derive_client_key_base64url;
    use futures::executor::block_on;

    use super::*;
    use crate::adapter_rusqlite::RusqliteExecutor;
    use crate::crypto::{CryptoError, resolve_pepper};

    /// Deterministic clock for testing session expiry, hourly refresh, and login lockouts.
    struct FakeClock {
        /// Current unix timestamp in seconds.
        now: Cell<i64>,
    }

    impl FakeClock {
        /// Creates a clock starting at `start`.
        const fn new(start: i64) -> Self {
            Self {
                now: Cell::new(start),
            }
        }

        /// Advances the clock by `secs` seconds.
        fn advance(&self, secs: i64) {
            self.now.set(self.now.get().saturating_add(secs));
        }
    }

    impl Clock for &FakeClock {
        fn now_unix(&self) -> i64 {
            self.now.get()
        }
    }

    /// Creates a test service backed by an in-memory `rusqlite` database with migrations applied.
    fn make_service(
        clock: &FakeClock,
    ) -> Result<AccountService<RusqliteExecutor, &FakeClock, SystemEntropy>, StoreError> {
        let migrations = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
        let exec = RusqliteExecutor::open_in_memory_with_migrations(&migrations)?;
        let pepper = resolve_pepper(Some("test-pepper-secret"), None)
            .map_err(|e| StoreError::Backend(e.to_string()))?;
        Ok(AccountService::new(
            SqlAccountStore::new(exec),
            pepper,
            clock,
            SystemEntropy,
        ))
    }

    /// Extracts the `Set-Cookie` header value from a response.
    fn set_cookie(resp: &HttpResponse) -> Option<&str> {
        resp.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("Set-Cookie"))
            .map(|(_, v)| v.as_str())
    }

    /// Extracts `botzin_session=<token>` from a `Set-Cookie` header for sending in `Cookie`.
    fn cookie_pair(resp: &HttpResponse) -> Option<String> {
        let header = set_cookie(resp)?;
        header.split(';').next().map(str::to_owned)
    }

    /// Builds a same-origin request for tests.
    fn make_req(method: &str, path: &str, cookie: Option<String>, body: &[u8]) -> HttpRequest {
        HttpRequest {
            method: method.to_owned(),
            path: path.to_owned(),
            request_origin: "https://botzin.example".to_owned(),
            origin: Some("https://botzin.example".to_owned()),
            sec_fetch_site: Some("same-origin".to_owned()),
            cookie,
            body: body.to_vec(),
        }
    }

    /// Verifies `PRAGMA table_info` matches the expected columns of every migrated table.
    // spec: docs/specs/networking/accounts.md
    #[test]
    fn migrations_schema_matches_row_structs() {
        let clock = FakeClock::new(1_700_000_000);
        let svc = make_service(&clock).unwrap();
        let exec = svc.store().executor();

        assert_eq!(
            exec.table_columns("accounts").unwrap(),
            vec![
                "id",
                "username_canonical",
                "username_display",
                "password_salt",
                "password_hash",
                "kdf_version",
                "profile_revision",
                "created_at",
            ]
        );
        assert_eq!(
            exec.table_columns("sessions").unwrap(),
            vec![
                "id",
                "account_id",
                "secret_hash",
                "last_verified_at",
                "created_at",
            ]
        );
        assert_eq!(
            exec.table_columns("profile_fields").unwrap(),
            vec!["account_id", "field_name", "field_value", "updated_at"]
        );
        assert_eq!(
            exec.table_columns("login_throttles").unwrap(),
            vec![
                "username_canonical",
                "failed_attempts",
                "locked_until",
                "updated_at",
            ]
        );
    }

    /// Verifies pepper resolution requires `ACCOUNT_PEPPER` outside `ENVIRONMENT=development`.
    // spec: docs/specs/networking/accounts.md#credentials
    #[test]
    fn pepper_resolution_rules() {
        assert_eq!(resolve_pepper(None, None), Err(CryptoError::MissingPepper));
        assert_eq!(
            resolve_pepper(Some(""), Some("production")),
            Err(CryptoError::MissingPepper)
        );
        assert!(resolve_pepper(None, Some("development")).is_ok());
        assert_eq!(
            resolve_pepper(Some("prod-secret"), Some("development")).unwrap(),
            b"prod-secret"
        );
    }

    /// Verifies `GET /api/account/health` and CSRF rejection on non-GET routes.
    // spec: docs/specs/networking/accounts.md#sessions
    #[test]
    fn health_and_csrf_enforcement() {
        let clock = FakeClock::new(1_700_000_000);
        let svc = make_service(&clock).unwrap();

        let health = block_on(svc.handle(&HttpRequest {
            method: "GET".to_owned(),
            path: "/api/account/health".to_owned(),
            request_origin: "https://botzin.example".to_owned(),
            origin: None,
            sec_fetch_site: None,
            cookie: None,
            body: Vec::new(),
        }));
        assert_eq!(health.status, 200);
        assert_eq!(
            serde_json::from_slice::<HealthResponse>(&health.body).unwrap(),
            HealthResponse { ok: true }
        );

        // Missing Origin and Sec-Fetch-Site on POST -> 403.
        let missing_csrf = block_on(svc.handle(&HttpRequest {
            method: "POST".to_owned(),
            path: "/api/account/logout".to_owned(),
            request_origin: "https://botzin.example".to_owned(),
            origin: None,
            sec_fetch_site: None,
            cookie: None,
            body: Vec::new(),
        }));
        assert_eq!(missing_csrf.status, 403);

        // Cross-origin Origin header -> 403.
        let cross_origin = block_on(svc.handle(&HttpRequest {
            method: "POST".to_owned(),
            path: "/api/account/logout".to_owned(),
            request_origin: "https://botzin.example".to_owned(),
            origin: Some("https://evil.example".to_owned()),
            sec_fetch_site: Some("cross-site".to_owned()),
            cookie: None,
            body: Vec::new(),
        }));
        assert_eq!(cross_origin.status, 403);

        // Sec-Fetch-Site: same-origin alone -> allowed (204).
        let sfs_only = block_on(svc.handle(&HttpRequest {
            method: "POST".to_owned(),
            path: "/api/account/logout".to_owned(),
            request_origin: "https://botzin.example".to_owned(),
            origin: None,
            sec_fetch_site: Some("same-origin".to_owned()),
            cookie: None,
            body: Vec::new(),
        }));
        assert_eq!(sfs_only.status, 204);
    }

    /// Verifies register, case-insensitive 409 conflict, session cookie attributes, and logout.
    // spec: docs/specs/networking/accounts.md#routes
    #[test]
    fn register_conflict_session_and_logout_flow() {
        let clock = FakeClock::new(1_700_000_000);
        let svc = make_service(&clock).unwrap();
        let key = derive_client_key_base64url("Bot_One", "super secret pass").unwrap();

        let mut initial_fields = BTreeMap::new();
        let _ = initial_fields.insert("avatar".to_owned(), r#"{"bot":17}"#.to_owned());
        let reg_body = serde_json::to_vec(&RegisterRequest {
            username: "Bot_One".to_owned(),
            key: key.clone(),
            remember: true,
            fields: initial_fields,
        })
        .unwrap();

        let reg = block_on(svc.handle(&make_req("POST", "/api/account/register", None, &reg_body)));
        assert_eq!(reg.status, 201);
        let reg_json: RegisterResponse = serde_json::from_slice(&reg.body).unwrap();
        assert_eq!(reg_json.username, "Bot_One");
        assert_eq!(reg_json.revision, 1);

        let cookie_hdr = set_cookie(&reg).unwrap();
        assert!(cookie_hdr.contains("HttpOnly"));
        assert!(cookie_hdr.contains("Secure"));
        assert!(cookie_hdr.contains("SameSite=Lax"));
        assert!(cookie_hdr.contains("Path=/api/account"));
        assert!(cookie_hdr.contains("Max-Age=34560000"));

        // Duplicate username with different case -> 409.
        let dup_body = serde_json::to_vec(&RegisterRequest {
            username: "bot_one".to_owned(),
            key,
            remember: false,
            fields: BTreeMap::new(),
        })
        .unwrap();
        let dup = block_on(svc.handle(&make_req("POST", "/api/account/register", None, &dup_body)));
        assert_eq!(dup.status, 409);

        let cookie = cookie_pair(&reg).unwrap();
        let sess = block_on(svc.handle(&make_req(
            "GET",
            "/api/account/session",
            Some(cookie.clone()),
            &[],
        )));
        assert_eq!(sess.status, 200);
        assert_eq!(
            serde_json::from_slice::<SessionResponse>(&sess.body).unwrap(),
            SessionResponse {
                username: "Bot_One".to_owned(),
            }
        );

        let logout = block_on(svc.handle(&make_req(
            "POST",
            "/api/account/logout",
            Some(cookie.clone()),
            &[],
        )));
        assert_eq!(logout.status, 204);
        assert!(set_cookie(&logout).unwrap().contains("Max-Age=0"));

        let after =
            block_on(svc.handle(&make_req("GET", "/api/account/session", Some(cookie), &[])));
        assert_eq!(after.status, 401);
    }

    /// Verifies `GET /api/account/profile`, `PATCH /api/account/profile`, and device-only rejection.
    // spec: docs/specs/networking/accounts.md#profile
    #[test]
    fn profile_get_patch_and_device_only_rejection() {
        let clock = FakeClock::new(1_700_000_000);
        let svc = make_service(&clock).unwrap();
        let key = derive_client_key_base64url("Bot_Two", "super secret pass").unwrap();

        let mut initial_fields = BTreeMap::new();
        let _ = initial_fields.insert("avatar".to_owned(), r#"{"bot":17}"#.to_owned());
        let reg_body = serde_json::to_vec(&RegisterRequest {
            username: "Bot_Two".to_owned(),
            key,
            remember: false,
            fields: initial_fields,
        })
        .unwrap();
        let reg = block_on(svc.handle(&make_req("POST", "/api/account/register", None, &reg_body)));
        assert_eq!(reg.status, 201);
        let cookie = cookie_pair(&reg).unwrap();

        let mut set_map = BTreeMap::new();
        let _ = set_map.insert("settings.audio".to_owned(), r#"{"vol":80}"#.to_owned());
        let patch_body = serde_json::to_vec(&PatchProfileRequest {
            set: set_map,
            remove: vec!["avatar".to_owned()],
        })
        .unwrap();
        let patch = block_on(svc.handle(&make_req(
            "PATCH",
            "/api/account/profile",
            Some(cookie.clone()),
            &patch_body,
        )));
        assert_eq!(patch.status, 200);
        assert_eq!(
            serde_json::from_slice::<PatchProfileResponse>(&patch.body).unwrap(),
            PatchProfileResponse { revision: 2 }
        );

        let mut bad_set = BTreeMap::new();
        let _ = bad_set.insert("room".to_owned(), "secret".to_owned());
        let bad_patch = block_on(
            svc.handle(&make_req(
                "PATCH",
                "/api/account/profile",
                Some(cookie.clone()),
                &serde_json::to_vec(&PatchProfileRequest {
                    set: bad_set,
                    remove: Vec::new(),
                })
                .unwrap(),
            )),
        );
        assert_eq!(bad_patch.status, 400);

        let prof =
            block_on(svc.handle(&make_req("GET", "/api/account/profile", Some(cookie), &[])));
        assert_eq!(prof.status, 200);
        let prof_json: ProfileResponse = serde_json::from_slice(&prof.body).unwrap();
        assert_eq!(prof_json.revision, 2);
        assert_eq!(prof_json.fields.len(), 1);
        assert_eq!(
            prof_json.fields.get("settings.audio").map(String::as_str),
            Some(r#"{"vol":80}"#)
        );
    }

    /// Verifies login throttling (5 failed logins -> 60 s wait), generic 401 error, remember=false
    /// cookie (no Max-Age), hourly refresh, and 30-day inactivity expiry.
    // spec: docs/specs/networking/accounts.md#sessions
    #[test]
    fn login_throttle_session_refresh_and_expiry() {
        let clock = FakeClock::new(1_700_000_000);
        let svc = make_service(&clock).unwrap();
        let good_key = derive_client_key_base64url("Hero_99", "correct horse pass").unwrap();
        let bad_key = derive_client_key_base64url("Hero_99", "wrong password here").unwrap();

        let reg_body = serde_json::to_vec(&RegisterRequest {
            username: "Hero_99".to_owned(),
            key: good_key.clone(),
            remember: false,
            fields: BTreeMap::new(),
        })
        .unwrap();
        let reg = block_on(svc.handle(&make_req("POST", "/api/account/register", None, &reg_body)));
        assert_eq!(reg.status, 201);
        assert!(!set_cookie(&reg).unwrap().contains("Max-Age="));

        // Unknown username vs wrong password return identical 401 error body.
        let unknown = block_on(
            svc.handle(&make_req(
                "POST",
                "/api/account/login",
                None,
                &serde_json::to_vec(&LoginRequest {
                    username: "Nobody_1".to_owned(),
                    key: bad_key.clone(),
                    remember: false,
                })
                .unwrap(),
            )),
        );
        assert_eq!(unknown.status, 401);

        let wrong_body = serde_json::to_vec(&LoginRequest {
            username: "hero_99".to_owned(),
            key: bad_key,
            remember: false,
        })
        .unwrap();

        // 5 failed logins -> each returns 401, matching unknown username body.
        for _ in 0..5 {
            let fail =
                block_on(svc.handle(&make_req("POST", "/api/account/login", None, &wrong_body)));
            assert_eq!(fail.status, 401);
            assert_eq!(fail.body, unknown.body);
        }

        // 6th attempt within 60 s -> 429 with retryAfter.
        clock.advance(10);
        let locked = block_on(
            svc.handle(&make_req(
                "POST",
                "/api/account/login",
                None,
                &serde_json::to_vec(&LoginRequest {
                    username: "Hero_99".to_owned(),
                    key: good_key.clone(),
                    remember: false,
                })
                .unwrap(),
            )),
        );
        assert_eq!(locked.status, 429);
        let rl: RateLimitResponse = serde_json::from_slice(&locked.body).unwrap();
        assert_eq!(rl.retry_after, 50);

        // After 60 s wait, login succeeds and clears the throttle.
        clock.advance(50);
        let ok_login = block_on(
            svc.handle(&make_req(
                "POST",
                "/api/account/login",
                None,
                &serde_json::to_vec(&LoginRequest {
                    username: "hero_99".to_owned(),
                    key: good_key,
                    remember: false,
                })
                .unwrap(),
            )),
        );
        assert_eq!(ok_login.status, 200);
        assert!(!set_cookie(&ok_login).unwrap().contains("Max-Age="));
        let cookie = cookie_pair(&ok_login).unwrap();

        // The cookie is never rewritten (a remembered session keeps its Max-Age, a tab-only one stays tab-only);
        // the hourly activity refresh happens in storage only.
        let session = |c: &str| {
            block_on(svc.handle(&make_req(
                "GET",
                "/api/account/session",
                Some(c.to_owned()),
                &[],
            )))
        };
        for _ in 0..2 {
            clock.advance(1_800);
            let checked = session(&cookie);
            assert_eq!(checked.status, 200);
            assert!(set_cookie(&checked).is_none());
        }
        // Just under 30 days after the refresh at 1 hour (over 30 days after login): still valid.
        clock.advance(SESSION_EXPIRY_SECS - 10);
        assert_eq!(session(&cookie).status, 200);
        // After 30 days of inactivity: session expires -> 401.
        clock.advance(SESSION_EXPIRY_SECS);
        assert_eq!(session(&cookie).status, 401);
    }
}
