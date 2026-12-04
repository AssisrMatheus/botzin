//! Target-neutral HTTP account service implementing all `/api/account/` routes (`T-509`, `ADR 0060`).
//!
//! spec: docs/specs/networking/accounts.md#routes

use base64::Engine as _;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use botzin_account::{
    ErrorResponse, ForgotPasswordRequest, HealthResponse, LoginRequest, LoginResponse,
    PatchProfileRequest, PatchProfileResponse, ProfileResponse, RateLimitResponse, RegisterRequest,
    RegisterResponse, ResetCheckRequest, ResetCheckResponse, ResetPasswordRequest, SessionResponse,
    UpdateEmailRequest, decode_client_key, is_device_only_field, validate_email,
    validate_field_name, validate_field_value, validate_profile_fields, validate_username,
};
use serde::{Deserialize, Serialize};

use crate::crypto::{
    CURRENT_KDF_VERSION, USER_SALT_LEN, constant_time_eq, hash_client_key, sha256,
    verify_client_key,
};
use crate::email::adapter::EmailAdapter;
use crate::email::template::{
    EmailLocale, build_reset_link, build_verify_link, render_password_reset_email,
    render_verify_email,
};
use crate::session::{
    ID_RANDOM_LEN, SESSION_EXPIRY_SECS, SESSION_REFRESH_INTERVAL_SECS, SESSION_SECRET_LEN,
    encode_base32_id, extract_session_cookie, format_clear_session_cookie, format_session_cookie,
    generate_session_token, parse_session_token,
};
use crate::store::{
    AccountRow, CreateAccountInput, EmailVerificationRow, PasswordResetRow, SessionRow,
    SqlAccountStore, SqlExecutor, StoreError,
};
use crate::turnstile::TurnstileVerifier;

mod progression;

/// Number of consecutive failed logins before a username is locked out.
pub const MAX_FAILED_LOGINS: i64 = 5;

/// Duration in seconds of the per-username login lockout after [`MAX_FAILED_LOGINS`] failures.
pub const LOGIN_LOCKOUT_SECS: i64 = 60;

/// Number of random bytes in a password-reset token.
// spec: docs/specs/networking/accounts.md#password-reset
pub const RESET_TOKEN_LEN: usize = 32;

/// Password-reset token lifetime in minutes (30 minutes).
// spec: docs/specs/networking/accounts.md#password-reset
pub const RESET_TOKEN_EXPIRY_MINUTES: u64 = 30;

/// Password-reset token lifetime in seconds (30 minutes).
// spec: docs/specs/networking/accounts.md#password-reset
pub const RESET_TOKEN_EXPIRY_SECS: i64 = 30 * 60;

/// Minimum interval in seconds between password-reset e-mails for one account (5 minutes).
// spec: docs/specs/networking/accounts.md#password-reset
pub const RESET_THROTTLE_SECS: i64 = 5 * 60;

/// Number of random bytes in an e-mail verification token.
// spec: docs/specs/networking/accounts.md#e-mail-verification
pub const VERIFY_TOKEN_LEN: usize = 32;

/// Length of an e-mail verification token as base64url text (32 bytes, unpadded).
// spec: docs/specs/networking/accounts.md#e-mail-verification
pub const VERIFY_TOKEN_TEXT_LEN: usize = 43;

/// E-mail verification link lifetime in hours (24 hours).
// spec: docs/specs/networking/accounts.md#e-mail-verification
pub const VERIFY_TOKEN_EXPIRY_HOURS: u64 = 24;

/// E-mail verification link lifetime in seconds (24 hours).
// spec: docs/specs/networking/accounts.md#e-mail-verification
pub const VERIFY_TOKEN_EXPIRY_SECS: i64 = 24 * 60 * 60;

/// Minimum interval in seconds between verification e-mails sent by logins for one account (5 minutes).
// spec: docs/specs/networking/accounts.md#e-mail-verification
pub const VERIFY_THROTTLE_SECS: i64 = 5 * 60;

/// The `locale` field `register` and `login` bodies may carry for the verification e-mail.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[derive(Debug, Default, Deserialize)]
struct LocaleField {
    /// Requested e-mail locale; `en` when absent.
    #[serde(default)]
    locale: String,
}

/// `POST /api/account/verify` request body.
// spec: docs/specs/networking/accounts.md#e-mail-verification
#[derive(Debug, Deserialize)]
struct VerifyRequest {
    /// Base64url verification token from the e-mail link.
    token: String,
}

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
    /// Client IP address from `CF-Connecting-IP`, if present (forwarded to Turnstile `siteverify`).
    pub remote_ip: Option<String>,
    /// Raw query string without the leading `?` (empty when there is none).
    pub query: String,
    /// Value of the `X-Botzin-Service-Secret` header, if present (internal progression routes only).
    pub service_secret: Option<String>,
    /// Raw UTF-8 request body bytes.
    pub body: Vec<u8>,
}

/// Anonymous player feedback submitted by the game shell.
#[derive(Deserialize)]
struct FeedbackRequest {
    /// Short subject displayed to administrators.
    subject: String,
    /// Player-authored Markdown, preserved verbatim.
    text: String,
    /// Optional player-supplied game settings, restricted to JSON objects.
    settings: Option<serde_json::Map<String, serde_json::Value>>,
    /// Independently attached developer lever values.
    levers: Option<serde_json::Map<String, serde_json::Value>>,
    /// Optional JPEG captured by the player, encoded as a data URL.
    screenshot: Option<String>,
}

/// Maximum decoded JPEG attachment size accepted by D1.
const MAX_SCREENSHOT_BYTES: usize = 500 * 1024;

/// Decodes a canonical JPEG data URL and verifies its JPEG headers and end marker.
fn decode_screenshot(url: &str) -> Option<Vec<u8>> {
    let encoded = url.strip_prefix("data:image/jpeg;base64,")?;
    if encoded.len() > MAX_SCREENSHOT_BYTES.div_ceil(3) * 4 {
        return None;
    }
    let bytes = STANDARD.decode(encoded).ok()?;
    if bytes.len() > MAX_SCREENSHOT_BYTES || !bytes.ends_with(&[0xff, 0xd9]) {
        return None;
    }
    let _ = image::codecs::jpeg::JpegDecoder::new(std::io::Cursor::new(&bytes)).ok()?;
    Some(bytes)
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

/// Profile transfers, feedback with JPEGs and internal batches use the larger request limit.
pub(crate) fn body_limit(path: &str) -> usize {
    if matches!(
        path,
        "/api/account/register" | "/api/account/profile" | "/api/account/feedback"
    ) || path.starts_with(progression::INTERNAL_PREFIX)
    {
        1024 * 1024
    } else {
        64 * 1024
    }
}

/// Result of authenticating a request's `botzin_session` cookie.
struct AuthenticatedSession {
    /// Authenticated account row.
    account: AccountRow,
}

/// Optional-account HTTP service over a swappable [`SqlExecutor`] (`INV-DATA-002`).
// spec: docs/specs/networking/accounts.md#routes
pub struct AccountService<E, C, R, T, M> {
    /// SQL-backed account store.
    store: SqlAccountStore<E>,
    /// Server-side HMAC pepper.
    pepper: Vec<u8>,
    /// Wall clock.
    clock: C,
    /// Cryptographic RNG.
    entropy: R,
    /// Cloudflare Turnstile verifier (no-op when `TURNSTILE_SECRET_KEY` is unset).
    turnstile: T,
    /// E-mail delivery adapter (`log` or `disabled`).
    email: M,
    /// Public site origin for password-reset links (`ACCOUNT_SITE_URL`), or `None` to use the request origin.
    site_url: Option<String>,
    /// The game's public assets directory, used to locate the e-mail artwork.
    assets_base_url: Option<String>,
    /// Secret that authorises `/internal/progression/` calls and signs seat tickets; `None` disables them.
    service_secret: Option<Vec<u8>>,
}

impl<E: SqlExecutor, C: Clock, R: Entropy, T: TurnstileVerifier, M: EmailAdapter>
    AccountService<E, C, R, T, M>
{
    /// Creates a new account service.
    #[must_use]
    pub const fn new(
        store: SqlAccountStore<E>,
        pepper: Vec<u8>,
        clock: C,
        entropy: R,
        turnstile: T,
        email: M,
        site_url: Option<String>,
    ) -> Self {
        Self {
            store,
            pepper,
            clock,
            entropy,
            turnstile,
            email,
            site_url,
            assets_base_url: None,
            service_secret: None,
        }
    }

    /// Configures e-mail pictures from the same public assets base as the game.
    #[must_use]
    pub fn with_assets_base(mut self, assets_base: Option<String>) -> Self {
        self.assets_base_url = assets_base;
        self
    }

    /// Sets the service secret that authorises `/internal/progression/` calls and signs seat tickets
    /// (`ACCOUNTS_SERVICE_SECRET`). Without it those routes answer 503.
    #[must_use]
    pub fn with_service_secret(mut self, secret: Option<Vec<u8>>) -> Self {
        self.service_secret = secret;
        self
    }

    /// Borrows the underlying store.
    #[must_use]
    pub const fn store(&self) -> &SqlAccountStore<E> {
        &self.store
    }

    /// Dispatches one HTTP request under `/api/account/`.
    // spec: docs/specs/networking/accounts.md#routes
    pub async fn handle(&self, req: &HttpRequest) -> HttpResponse {
        if req.body.len() > body_limit(&req.path) {
            return HttpResponse::error(413, "request_too_large");
        }
        // Service-to-service calls carry the secret instead of a browser's origin, so they skip the CSRF check.
        if req.path.starts_with(progression::INTERNAL_PREFIX) {
            return self.handle_internal(req).await;
        }
        if !matches!(req.method.as_str(), "GET" | "HEAD") && !is_same_origin(req) {
            return HttpResponse::error(403, "csrf_rejected");
        }

        match (req.method.as_str(), req.path.as_str()) {
            ("GET" | "HEAD", path) if path.starts_with(crate::email::assets::ROUTE) => {
                serve_picture(path)
            }
            ("GET", "/api/account/health") => HttpResponse::json(200, &HealthResponse { ok: true }),
            ("GET", "/api/account/session") => self.handle_session(req).await,
            ("POST", "/api/account/feedback") => self.handle_feedback(&req.body).await,
            ("POST", "/api/account/register") => self.handle_register(req).await,
            ("POST", "/api/account/login") => self.handle_login(req).await,
            ("POST", "/api/account/verify") => self.handle_verify(req).await,
            ("POST", "/api/account/logout") => self.handle_logout(req).await,
            ("GET", "/api/account/profile") => self.handle_get_profile(req).await,
            ("PATCH", "/api/account/profile") => self.handle_patch_profile(req).await,
            ("POST", "/api/account/forgot") => self.handle_forgot(req).await,
            ("POST", "/api/account/reset/check") => self.handle_reset_check(req).await,
            ("POST", "/api/account/reset") => self.handle_reset(req).await,
            ("PUT", "/api/account/email") => self.handle_put_email(req).await,
            ("GET", "/api/account/progression") => self.handle_progression(req).await,
            ("GET", "/api/account/seat-ticket") => self.handle_seat_ticket(req).await,
            ("GET", "/api/account/ranking") => self.handle_ranking(req).await,
            _ => HttpResponse::error(404, "not_found"),
        }
    }

    /// Stores the anonymous report independently of account sessions.
    async fn handle_feedback(&self, body: &[u8]) -> HttpResponse {
        let Ok(feedback) = serde_json::from_slice::<FeedbackRequest>(body) else {
            return HttpResponse::error(400, "invalid_feedback");
        };
        if feedback.subject.trim().is_empty()
            || feedback.subject.chars().count() > 160
            || feedback.text.trim().is_empty()
            || feedback.text.chars().count() > 8000
        {
            return HttpResponse::error(400, "invalid_feedback");
        }
        let screenshot = match feedback.screenshot.as_deref().map(decode_screenshot) {
            Some(Some(bytes)) => Some(bytes),
            Some(None) => return HttpResponse::error(400, "invalid_feedback"),
            None => None,
        };
        let serialize = |object| serde_json::Value::Object(object).to_string();
        let settings = feedback.settings.map(serialize);
        let levers = feedback.levers.map(serialize);
        match self
            .store
            .save_feedback(
                &feedback.subject,
                &feedback.text,
                self.clock.now_unix(),
                settings.as_deref(),
                levers.as_deref(),
                screenshot.as_deref(),
            )
            .await
        {
            Ok(()) => HttpResponse::json(201, &HealthResponse { ok: true }),
            Err(_) => HttpResponse::error(503, "storage_unavailable"),
        }
    }

    /// Verifies a Turnstile token when Turnstile is active; returns `Some(403)` on failure.
    // spec: docs/specs/networking/accounts.md#bot-protection
    async fn check_turnstile(
        &self,
        token: Option<&str>,
        req: &HttpRequest,
    ) -> Option<HttpResponse> {
        match self.turnstile.verify(token, req.remote_ip.as_deref()).await {
            Ok(true) => None,
            Ok(false) | Err(_) => Some(HttpResponse::error(403, "turnstile_failed")),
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

    /// `POST /api/account/register`: stores an unverified account with its fields and sends the link.
    // spec: docs/specs/networking/accounts.md#routes
    async fn handle_register(&self, req: &HttpRequest) -> HttpResponse {
        let Ok(payload) = serde_json::from_slice::<RegisterRequest>(&req.body) else {
            return HttpResponse::error(400, "invalid_json");
        };
        if let Some(resp) = self
            .check_turnstile(payload.turnstile.as_deref(), req)
            .await
        {
            return resp;
        }
        let Ok(validated_user) = validate_username(&payload.username) else {
            return HttpResponse::error(400, "invalid_username");
        };
        let Ok(client_key) = decode_client_key(&payload.key) else {
            return HttpResponse::error(400, "invalid_key");
        };
        let Some(canonical_email) = payload
            .email
            .as_deref()
            .and_then(|raw_email| validate_email(raw_email).ok())
        else {
            return HttpResponse::error(400, "invalid_email");
        };
        if validate_profile_fields(&payload.fields).is_err() {
            return HttpResponse::error(400, "invalid_fields");
        }
        if !self.email.is_available() || self.link_site(req).is_none() {
            return HttpResponse::error(503, "email_unavailable");
        }

        let mut account_id_bytes = [0u8; ID_RANDOM_LEN];
        let mut user_salt = [0u8; USER_SALT_LEN];
        if self.entropy.fill_bytes(&mut account_id_bytes).is_err()
            || self.entropy.fill_bytes(&mut user_salt).is_err()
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
            email: Some(canonical_email.clone()),
            email_verified_at: None,
        };
        let Ok((verification, token)) = self.new_verification(&account_id, payload.remember, now)
        else {
            return HttpResponse::error(500, "entropy_error");
        };

        // A name held by an unverified account whose link has expired is free again.
        if self
            .store
            .delete_expired_unverified_account(&account.username_canonical, now)
            .await
            .is_err()
        {
            return HttpResponse::error(500, "internal_error");
        }
        match self
            .store
            .create_account(CreateAccountInput {
                account: &account,
                fields: &payload.fields,
                verification: &verification,
                now,
            })
            .await
        {
            Ok(()) => {
                let locale = serde_json::from_slice::<LocaleField>(&req.body).unwrap_or_default();
                self.deliver_verification(&account, &canonical_email, &token, &locale.locale, req)
                    .await;
                HttpResponse::json(
                    202,
                    &RegisterResponse {
                        username: validated_user.display,
                    },
                )
            }
            Err(StoreError::UniqueViolation) => HttpResponse::error(409, "username_taken"),
            Err(_) => HttpResponse::error(500, "internal_error"),
        }
    }

    /// The site the mailed links point to: `ACCOUNT_SITE_URL`, else the request's origin when it is a
    /// loopback one (local development). A forged `Host` plus a matching `Origin` passes the same-origin
    /// check, so any other request origin is never put in a mailed link; `None` then means the link cannot
    /// be built and the route answers like an unavailable e-mail adapter.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    fn link_site<'a>(&'a self, req: &'a HttpRequest) -> Option<&'a str> {
        self.site_url
            .as_deref()
            .filter(|s| !s.is_empty())
            .or_else(|| {
                is_loopback_origin(&req.request_origin).then_some(req.request_origin.as_str())
            })
    }

    /// Draws a fresh verification token and returns its row (hash, expiry) with the base64url token.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    fn new_verification(
        &self,
        account_id: &str,
        remember: bool,
        now: i64,
    ) -> Result<(EmailVerificationRow, String), ()> {
        let mut token_bytes = [0u8; VERIFY_TOKEN_LEN];
        self.entropy.fill_bytes(&mut token_bytes).map_err(|_| ())?;
        Ok((
            EmailVerificationRow {
                account_id: account_id.to_owned(),
                token_hash: sha256(&token_bytes),
                remember,
                expires_at: now.saturating_add(VERIFY_TOKEN_EXPIRY_SECS),
                created_at: now,
            },
            URL_SAFE_NO_PAD.encode(token_bytes),
        ))
    }

    /// Sends the verification link; a failed send is logged and ignored (the next login sends it again).
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    async fn deliver_verification(
        &self,
        account: &AccountRow,
        recipient: &str,
        token: &str,
        raw_locale: &str,
        req: &HttpRequest,
    ) {
        let Some(site) = self.link_site(req) else {
            return;
        };
        let locale = EmailLocale::from_request(raw_locale);
        let link = build_verify_link(site, locale, token);
        let message = render_verify_email(
            recipient,
            locale,
            &account.username_display,
            &link,
            VERIFY_TOKEN_EXPIRY_HOURS,
            &crate::email::assets::base_url(site, self.assets_base_url.as_deref()),
        );
        if let Err(err) = self.email.send(&message).await {
            #[cfg(target_arch = "wasm32")]
            worker::console_error!("[accounts/email] verification send failed: {err}");
            #[cfg(not(target_arch = "wasm32"))]
            let _ = err;
        }
    }

    /// Answers 403 `email_unverified` for the right credentials of an unverified account, sending a new
    /// link unless one went out in the last 5 minutes.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    async fn refuse_unverified_login(
        &self,
        account: &AccountRow,
        payload: &LoginRequest,
        req: &HttpRequest,
        now: i64,
    ) -> HttpResponse {
        let Ok(existing) = self
            .store
            .find_email_verification_by_account(&account.id)
            .await
        else {
            return HttpResponse::error(500, "internal_error");
        };
        let recent = existing
            .as_ref()
            .is_some_and(|v| now.saturating_sub(v.created_at) < VERIFY_THROTTLE_SECS);
        if !recent
            && self.email.is_available()
            && self.link_site(req).is_some()
            && let Some(recipient) = account.email.as_deref()
        {
            let remember = existing.as_ref().map_or(payload.remember, |v| v.remember);
            let Ok((row, token)) = self.new_verification(&account.id, remember, now) else {
                return HttpResponse::error(500, "entropy_error");
            };
            match self.store.save_email_verification(&row, recipient).await {
                Ok(true) => {}
                Ok(false) => return HttpResponse::error(403, "email_unverified"),
                Err(_) => return HttpResponse::error(500, "internal_error"),
            }
            let locale = serde_json::from_slice::<LocaleField>(&req.body).unwrap_or_default();
            self.deliver_verification(account, recipient, &token, &locale.locale, req)
                .await;
        }
        HttpResponse::error(403, "email_unverified")
    }

    /// `POST /api/account/verify`: spends the link, verifies the account and logs it in.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    async fn handle_verify(&self, req: &HttpRequest) -> HttpResponse {
        let Ok(payload) = serde_json::from_slice::<VerifyRequest>(&req.body) else {
            return HttpResponse::error(400, "invalid_json");
        };
        let expired = || HttpResponse::error(410, "verify_expired");
        let now = self.clock.now_unix();
        // The token is spent by the statement that reads it, so two requests with one token give one session.
        let Some(row) = self.claim_verification(&payload.token, now).await else {
            return expired();
        };
        let Ok(Some(account)) = self.store.find_account_by_id(&row.account_id).await else {
            return expired();
        };
        self.issue_login_response(&account, row.remember, now).await
    }

    /// Verifies the token's account, spends the token and returns its row, or `None` for a malformed, unknown, spent or
    /// expired one. The token must be exactly 43 base64url characters (32 bytes); anything else is refused
    /// before the store is touched.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    async fn claim_verification(&self, raw_token: &str, now: i64) -> Option<EmailVerificationRow> {
        if raw_token.len() != VERIFY_TOKEN_TEXT_LEN {
            return None;
        }
        let decoded = URL_SAFE_NO_PAD.decode(raw_token.as_bytes()).ok()?;
        let token_bytes: [u8; VERIFY_TOKEN_LEN] = decoded.try_into().ok()?;
        let token_hash = sha256(&token_bytes);
        // Verified first, spent second: an account must never be unverified with no live link, or a
        // registration for its name arriving between the two statements would replace it.
        self.store
            .mark_email_verified_by_token(&token_hash, now)
            .await
            .ok()?;
        self.store
            .claim_email_verification(&token_hash, now)
            .await
            .ok()?
    }

    /// `POST /api/account/login`: verifies credentials with per-username throttle and issues a session.
    // spec: docs/specs/networking/accounts.md#routes
    async fn handle_login(&self, req: &HttpRequest) -> HttpResponse {
        let Ok(payload) = serde_json::from_slice::<LoginRequest>(&req.body) else {
            return HttpResponse::error(400, "invalid_json");
        };
        if let Some(resp) = self
            .check_turnstile(payload.turnstile.as_deref(), req)
            .await
        {
            return resp;
        }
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
            if self
                .store
                .increment_login_throttle(
                    &validated_user.canonical,
                    now,
                    MAX_FAILED_LOGINS,
                    LOGIN_LOCKOUT_SECS,
                )
                .await
                .is_err()
            {
                return HttpResponse::error(503, "storage_unavailable");
            }
            return HttpResponse::error(401, "invalid_credentials");
        };

        if existing_throttle.is_some()
            && self
                .store
                .clear_login_throttle(&validated_user.canonical)
                .await
                .is_err()
        {
            return HttpResponse::error(503, "storage_unavailable");
        }

        if account.email_verified_at.is_none() {
            return self
                .refuse_unverified_login(&account, &payload, req, now)
                .await;
        }

        self.issue_login_response(&account, payload.remember, now)
            .await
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
        if let Some(token) = req
            .cookie
            .as_deref()
            .and_then(extract_session_cookie)
            .and_then(parse_session_token)
            && self
                .store
                .revoke_session(&token.id, &sha256(&token.secret))
                .await
                .is_err()
        {
            return HttpResponse::error(503, "storage_unavailable");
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
        match self
            .store
            .apply_profile_patch(
                &auth.account.id,
                &patch.set,
                &patch.remove,
                next_revision,
                now,
            )
            .await
        {
            Ok(true) => {}
            Ok(false) => return HttpResponse::error(409, "profile_conflict"),
            Err(_) => return HttpResponse::error(500, "internal_error"),
        }

        let revision = u64::try_from(next_revision).unwrap_or(0);
        HttpResponse::json(200, &PatchProfileResponse { revision })
    }

    /// `POST /api/account/forgot`: sends a password-reset e-mail when the account exists, has an
    /// e-mail, and is not throttled. Always answers `202 {}` once Turnstile and adapter checks pass.
    // spec: docs/specs/networking/accounts.md#password-reset
    async fn handle_forgot(&self, req: &HttpRequest) -> HttpResponse {
        let Ok(payload) = serde_json::from_slice::<ForgotPasswordRequest>(&req.body) else {
            return HttpResponse::error(400, "invalid_json");
        };
        if let Some(resp) = self
            .check_turnstile(payload.turnstile.as_deref(), req)
            .await
        {
            return resp;
        }
        if !self.email.is_available() || self.link_site(req).is_none() {
            return HttpResponse::error(503, "email_unavailable");
        }

        let accepted = HttpResponse {
            status: 202,
            headers: vec![(
                "Content-Type".to_owned(),
                "application/json; charset=utf-8".to_owned(),
            )],
            body: b"{}".to_vec(),
        };

        let Ok(validated_user) = validate_username(&payload.username) else {
            return accepted;
        };
        let Ok(Some(account)) = self
            .store
            .find_account_by_canonical(&validated_user.canonical)
            .await
        else {
            return accepted;
        };
        let Some(recipient) = account.email.as_deref() else {
            return accepted;
        };

        let now = self.clock.now_unix();
        if let Ok(Some(last_sent)) = self.store.get_reset_throttle(&account.id).await
            && now.saturating_sub(last_sent) < RESET_THROTTLE_SECS
        {
            return accepted;
        }

        let mut token_bytes = [0u8; RESET_TOKEN_LEN];
        if self.entropy.fill_bytes(&mut token_bytes).is_err() {
            return HttpResponse::error(500, "entropy_error");
        }
        let token_str = URL_SAFE_NO_PAD.encode(token_bytes);
        let token_hash = sha256(&token_bytes);
        let reset_row = PasswordResetRow {
            account_id: account.id.clone(),
            token_hash,
            expires_at: now.saturating_add(RESET_TOKEN_EXPIRY_SECS),
            created_at: now,
        };
        match self
            .store
            .save_password_reset_and_throttle(&reset_row, now, recipient)
            .await
        {
            Ok(true) => {}
            Ok(false) => return accepted,
            Err(_) => return HttpResponse::error(500, "internal_error"),
        }

        let Some(site) = self.link_site(req) else {
            return accepted;
        };
        let locale = EmailLocale::from_request(&payload.locale);
        let link = build_reset_link(site, locale, &token_str);
        let message = render_password_reset_email(
            recipient,
            locale,
            &account.username_display,
            &link,
            RESET_TOKEN_EXPIRY_MINUTES,
            &crate::email::assets::base_url(site, self.assets_base_url.as_deref()),
        );

        if let Err(err) = self.email.send(&message).await {
            #[cfg(target_arch = "wasm32")]
            worker::console_error!("[accounts/email] send failed: {err}");
            #[cfg(not(target_arch = "wasm32"))]
            let _ = err;
        }

        accepted
    }

    /// `POST /api/account/reset/check`: validates a reset token and returns `{ "username" }` or `410`.
    // spec: docs/specs/networking/accounts.md#password-reset
    async fn handle_reset_check(&self, req: &HttpRequest) -> HttpResponse {
        let Ok(payload) = serde_json::from_slice::<ResetCheckRequest>(&req.body) else {
            return HttpResponse::error(400, "invalid_json");
        };
        let Some(reset) = self.lookup_valid_reset(&payload.token).await else {
            return HttpResponse::error(410, "reset_expired");
        };
        let Ok(Some(account)) = self.store.find_account_by_id(&reset.account_id).await else {
            return HttpResponse::error(410, "reset_expired");
        };
        HttpResponse::json(
            200,
            &ResetCheckResponse {
                username: account.username_display,
            },
        )
    }

    /// `POST /api/account/reset`: replaces the account's password salt/hash, drops every session,
    /// and spends the token atomically.
    // spec: docs/specs/networking/accounts.md#password-reset
    async fn handle_reset(&self, req: &HttpRequest) -> HttpResponse {
        let Ok(payload) = serde_json::from_slice::<ResetPasswordRequest>(&req.body) else {
            return HttpResponse::error(400, "invalid_json");
        };
        let Ok(client_key) = decode_client_key(&payload.key) else {
            return HttpResponse::error(400, "invalid_key");
        };
        let Some(reset) = self.lookup_valid_reset(&payload.token).await else {
            return HttpResponse::error(410, "reset_expired");
        };

        let mut user_salt = [0u8; USER_SALT_LEN];
        if self.entropy.fill_bytes(&mut user_salt).is_err() {
            return HttpResponse::error(500, "entropy_error");
        }
        let password_hash = hash_client_key(&self.pepper, &user_salt, &client_key);
        match self
            .store
            .complete_password_reset(
                &reset,
                &user_salt,
                &password_hash,
                CURRENT_KDF_VERSION,
                self.clock.now_unix(),
            )
            .await
        {
            Ok(true) => {}
            Ok(false) => return HttpResponse::error(410, "reset_expired"),
            Err(_) => return HttpResponse::error(503, "storage_unavailable"),
        }

        HttpResponse {
            status: 204,
            headers: Vec::new(),
            body: Vec::new(),
        }
    }

    /// `PUT /api/account/email`: sets or clears the authenticated account's e-mail address.
    // spec: docs/specs/networking/accounts.md#password-reset
    async fn handle_put_email(&self, req: &HttpRequest) -> HttpResponse {
        let Some(auth) = self.authenticate(req).await else {
            return HttpResponse::error(401, "unauthorized");
        };
        let Ok(payload) = serde_json::from_slice::<UpdateEmailRequest>(&req.body) else {
            return HttpResponse::error(400, "invalid_json");
        };
        let canonical = match payload.email.as_deref() {
            Some(raw_email) => match validate_email(raw_email) {
                Ok(c) => Some(c),
                Err(_) => return HttpResponse::error(400, "invalid_email"),
            },
            None => None,
        };
        if self
            .store
            .update_account_email(&auth.account.id, canonical.as_deref())
            .await
            .is_err()
        {
            return HttpResponse::error(500, "internal_error");
        }
        HttpResponse {
            status: 204,
            headers: Vec::new(),
            body: Vec::new(),
        }
    }

    /// Decodes a base64url reset token, looks up its `SHA-256` hash, and checks its 30-minute expiry.
    async fn lookup_valid_reset(&self, raw_token: &str) -> Option<PasswordResetRow> {
        let decoded = URL_SAFE_NO_PAD.decode(raw_token.as_bytes()).ok()?;
        let token_bytes: [u8; RESET_TOKEN_LEN] = decoded.try_into().ok()?;
        let token_hash = sha256(&token_bytes);
        let row = self
            .store
            .find_password_reset_by_hash(&token_hash)
            .await
            .ok()??;
        let now = self.clock.now_unix();
        if row.expires_at <= now {
            return None;
        }
        Some(row)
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
        Some(AuthenticatedSession { account })
    }
}

/// Answers one of the reset e-mail's pictures, cached for a year (its URL carries a content version), or 404.
// spec: docs/specs/networking/accounts.md#password-reset
fn serve_picture(path: &str) -> HttpResponse {
    crate::email::assets::picture(path).map_or_else(
        || HttpResponse::error(404, "not_found"),
        |bytes| HttpResponse {
            status: 200,
            headers: vec![
                ("Content-Type".to_owned(), "image/png".to_owned()),
                (
                    "Cache-Control".to_owned(),
                    "public, max-age=31536000, immutable".to_owned(),
                ),
            ],
            body: bytes.to_vec(),
        },
    )
}

/// Whether `origin` (`scheme://host[:port]`) is a loopback one: `localhost`, `127.0.0.1` or `[::1]`.
// spec: docs/specs/networking/accounts.md#e-mail-verification
fn is_loopback_origin(origin: &str) -> bool {
    let rest = origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
        .unwrap_or("");
    if let Some(inner) = rest.strip_prefix('[') {
        return inner.split(']').next() == Some("::1");
    }
    matches!(
        rest.split([':', '/']).next(),
        Some("localhost" | "127.0.0.1")
    )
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
    use std::cell::{Cell, RefCell};
    use std::collections::BTreeMap;
    use std::path::Path;

    use botzin_account::derive_client_key_base64url;
    use futures::executor::block_on;

    use super::*;
    use crate::adapter_rusqlite::RusqliteExecutor;
    use crate::crypto::{CryptoError, resolve_pepper};
    use crate::email::adapter::{EmailError, OutgoingEmail};
    use crate::email::adapters::disabled::DisabledEmailAdapter;
    use crate::email::adapters::log::{LogEmailAdapter, extract_action_link};
    use crate::store::BoxFuture;
    use crate::turnstile::{DisabledTurnstileVerifier, TurnstileError};

    /// Site URL (`ACCOUNT_SITE_URL`) of the test services, which is also their requests' origin.
    const SITE: &str = "https://botzin.example";

    /// Deterministic clock for testing session expiry, hourly refresh, and throttle windows.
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

    /// Recorded Turnstile verification call in tests.
    #[derive(Debug, Clone, PartialEq, Eq)]
    struct TurnstileCall {
        /// Token passed by the service.
        token: Option<String>,
        /// Client IP forwarded from `CF-Connecting-IP`.
        remote_ip: Option<String>,
    }

    /// Fake Turnstile verifier that accepts only one expected token and records all calls.
    struct FakeTurnstile {
        /// Token that is accepted; `None` simulates a transport error.
        expected_token: Option<String>,
        /// Recorded calls for assertions.
        calls: RefCell<Vec<TurnstileCall>>,
    }

    impl FakeTurnstile {
        /// Creates a verifier that accepts only `expected`.
        fn accepting(expected: &str) -> Self {
            Self {
                expected_token: Some(expected.to_owned()),
                calls: RefCell::new(Vec::new()),
            }
        }

        /// Creates a verifier that always returns a transport error.
        const fn failing_transport() -> Self {
            Self {
                expected_token: None,
                calls: RefCell::new(Vec::new()),
            }
        }
    }

    impl TurnstileVerifier for &FakeTurnstile {
        fn verify<'a>(
            &'a self,
            token: Option<&'a str>,
            remote_ip: Option<&'a str>,
        ) -> BoxFuture<'a, Result<bool, TurnstileError>> {
            self.calls.borrow_mut().push(TurnstileCall {
                token: token.map(str::to_owned),
                remote_ip: remote_ip.map(str::to_owned),
            });
            let result = match self.expected_token.as_deref() {
                Some(expected) => Ok(token == Some(expected)),
                None => Err(TurnstileError::Transport("simulated outage".to_owned())),
            };
            Box::pin(async move { result })
        }
    }

    /// Fake e-mail adapter that captures outgoing e-mails and can simulate delivery errors.
    struct CaptureEmailAdapter {
        /// Captured outgoing e-mails in send order.
        sent: RefCell<Vec<OutgoingEmail>>,
        /// When `true`, `send` returns [`EmailError::SendFailed`] after capturing.
        fail_send: Cell<bool>,
    }

    impl CaptureEmailAdapter {
        /// Creates an available capturing adapter that succeeds on send.
        const fn new() -> Self {
            Self {
                sent: RefCell::new(Vec::new()),
                fail_send: Cell::new(false),
            }
        }
    }

    impl EmailAdapter for &CaptureEmailAdapter {
        fn send<'a>(&'a self, message: &'a OutgoingEmail) -> BoxFuture<'a, Result<(), EmailError>> {
            self.sent.borrow_mut().push(message.clone());
            let fail = self.fail_send.get();
            Box::pin(async move {
                if fail {
                    Err(EmailError::SendFailed("provider 500".to_owned()))
                } else {
                    Ok(())
                }
            })
        }
    }

    /// Type alias for the default test service with Turnstile disabled and log e-mail adapter.
    type DefaultTestService<'a> = AccountService<
        RusqliteExecutor,
        &'a FakeClock,
        SystemEntropy,
        DisabledTurnstileVerifier,
        LogEmailAdapter,
    >;

    /// Creates a test service with custom Turnstile verifier, e-mail adapter, and site URL.
    fn make_service_with<T: TurnstileVerifier, M: EmailAdapter>(
        clock: &FakeClock,
        turnstile: T,
        email: M,
        site_url: Option<String>,
    ) -> Result<AccountService<RusqliteExecutor, &FakeClock, SystemEntropy, T, M>, StoreError> {
        let migrations = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
        let exec = RusqliteExecutor::open_in_memory_with_migrations(&migrations)?;
        let pepper = resolve_pepper(Some("test-pepper-secret"), None)
            .map_err(|e| StoreError::Backend(e.to_string()))?;
        Ok(AccountService::new(
            SqlAccountStore::new(exec),
            pepper,
            clock,
            SystemEntropy,
            turnstile,
            email,
            site_url,
        ))
    }

    /// Creates a test service backed by an in-memory `rusqlite` database with migrations applied.
    fn make_service(clock: &FakeClock) -> Result<DefaultTestService<'_>, StoreError> {
        make_service_with(
            clock,
            DisabledTurnstileVerifier,
            LogEmailAdapter,
            Some(SITE.to_owned()),
        )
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
            remote_ip: Some("203.0.113.42".to_owned()),
            query: String::new(),
            service_secret: None,
            body: body.to_vec(),
        }
    }

    /// Extracts the reset token from the `#reset=<token>` fragment in a rendered e-mail text body.
    fn extract_reset_token(email: &OutgoingEmail) -> Option<String> {
        let link = extract_action_link(&email.text)?;
        link.split_once("#reset=").map(|(_, tok)| tok.to_owned())
    }

    /// Sends one JSON-serialized request to `svc` and returns its response.
    fn send_json<T: TurnstileVerifier, M: EmailAdapter, B: Serialize>(
        svc: &AccountService<RusqliteExecutor, &FakeClock, SystemEntropy, T, M>,
        method: &str,
        path: &str,
        cookie: Option<String>,
        body: &B,
    ) -> HttpResponse {
        let bytes = serde_json::to_vec(body).unwrap_or_default();
        block_on(svc.handle(&make_req(method, path, cookie, &bytes)))
    }

    /// Registers a test user with optional e-mail and Turnstile token.
    fn post_register<T: TurnstileVerifier, M: EmailAdapter>(
        svc: &AccountService<RusqliteExecutor, &FakeClock, SystemEntropy, T, M>,
        username: &str,
        key: &str,
        email: Option<&str>,
        turnstile: Option<&str>,
    ) -> HttpResponse {
        let req = RegisterRequest {
            username: username.to_owned(),
            key: key.to_owned(),
            remember: false,
            fields: BTreeMap::new(),
            email: email.map(str::to_owned),
            turnstile: turnstile.map(str::to_owned),
        };
        send_json(svc, "POST", "/api/account/register", None, &req)
    }

    /// Registers `req` (a default e-mail when it has none), marks the account verified and logs it in:
    /// the `200` login answer with the session cookie that registration gave before `T-531`.
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    #[expect(
        clippy::unwrap_used,
        reason = "test helper, which clippy's cfg(test) detection misses behind all(test, ...)"
    )]
    fn register_verified<T: TurnstileVerifier, M: EmailAdapter>(
        svc: &AccountService<RusqliteExecutor, &FakeClock, SystemEntropy, T, M>,
        req: &RegisterRequest,
    ) -> HttpResponse {
        let mut req = req.clone();
        let _ = req
            .email
            .get_or_insert_with(|| "player@example.com".to_owned());
        let reg = send_json(svc, "POST", "/api/account/register", None, &req);
        assert_eq!(reg.status, 202, "{}", String::from_utf8_lossy(&reg.body));
        let account = block_on(
            svc.store()
                .find_account_by_canonical(&req.username.to_lowercase()),
        )
        .unwrap()
        .unwrap();
        block_on(svc.store().mark_email_verified(&account.id, 0)).unwrap();
        let login = LoginRequest {
            username: req.username,
            key: req.key,
            remember: req.remember,
            turnstile: req.turnstile,
        };
        let resp = send_json(svc, "POST", "/api/account/login", None, &login);
        assert_eq!(resp.status, 200);
        resp
    }

    /// Logs in a test user with an optional Turnstile token.
    fn post_login<T: TurnstileVerifier, M: EmailAdapter>(
        svc: &AccountService<RusqliteExecutor, &FakeClock, SystemEntropy, T, M>,
        username: &str,
        key: &str,
        turnstile: Option<&str>,
    ) -> HttpResponse {
        let req = LoginRequest {
            username: username.to_owned(),
            key: key.to_owned(),
            remember: false,
            turnstile: turnstile.map(str::to_owned),
        };
        send_json(svc, "POST", "/api/account/login", None, &req)
    }

    /// Calls `POST /api/account/forgot` for `username` and `locale`.
    fn post_forgot<T: TurnstileVerifier, M: EmailAdapter>(
        svc: &AccountService<RusqliteExecutor, &FakeClock, SystemEntropy, T, M>,
        username: &str,
        locale: &str,
        turnstile: Option<&str>,
    ) -> HttpResponse {
        let req = ForgotPasswordRequest {
            username: username.to_owned(),
            locale: locale.to_owned(),
            turnstile: turnstile.map(str::to_owned),
        };
        send_json(svc, "POST", "/api/account/forgot", None, &req)
    }

    /// Calls `POST /api/account/reset/check` for `token`.
    fn post_reset_check<T: TurnstileVerifier, M: EmailAdapter>(
        svc: &AccountService<RusqliteExecutor, &FakeClock, SystemEntropy, T, M>,
        token: &str,
    ) -> HttpResponse {
        let req = ResetCheckRequest {
            token: token.to_owned(),
        };
        send_json(svc, "POST", "/api/account/reset/check", None, &req)
    }

    /// Calls `POST /api/account/reset` for `token` and `key`.
    fn post_reset<T: TurnstileVerifier, M: EmailAdapter>(
        svc: &AccountService<RusqliteExecutor, &FakeClock, SystemEntropy, T, M>,
        token: &str,
        key: &str,
    ) -> HttpResponse {
        let req = ResetPasswordRequest {
            token: token.to_owned(),
            key: key.to_owned(),
        };
        send_json(svc, "POST", "/api/account/reset", None, &req)
    }

    /// Calls `PUT /api/account/email` with an optional session cookie and e-mail value.
    fn put_email<T: TurnstileVerifier, M: EmailAdapter>(
        svc: &AccountService<RusqliteExecutor, &FakeClock, SystemEntropy, T, M>,
        cookie: Option<String>,
        email: Option<&str>,
    ) -> HttpResponse {
        let req = UpdateEmailRequest {
            email: email.map(str::to_owned),
        };
        send_json(svc, "PUT", "/api/account/email", cookie, &req)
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
                "email",
                "committed_points",
                "committed_credits",
                "highest_level",
                "points_reached_at",
                "ranked_matches",
                "email_verified_at",
                "ranked_wins",
                "ranked_losses",
            ]
        );
        assert_eq!(
            exec.table_columns("match_awards").unwrap(),
            vec![
                "match_id",
                "account_id",
                "bonus",
                "credits",
                "state",
                "match_ended_at",
                "opponent_set_key",
                "created_at",
                "updated_at",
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
        assert_eq!(
            exec.table_columns("password_resets").unwrap(),
            vec!["account_id", "token_hash", "expires_at", "created_at"]
        );
        assert_eq!(
            exec.table_columns("reset_throttles").unwrap(),
            vec!["account_id", "last_sent_at"]
        );
        assert_eq!(
            exec.table_columns("email_verifications").unwrap(),
            vec![
                "account_id",
                "token_hash",
                "remember",
                "expires_at",
                "created_at"
            ]
        );
    }

    mod email_verification;
    mod ledger_flow;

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
            remote_ip: None,
            query: String::new(),
            service_secret: None,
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
            remote_ip: None,
            query: String::new(),
            service_secret: None,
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
            remote_ip: None,
            query: String::new(),
            service_secret: None,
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
            remote_ip: None,
            query: String::new(),
            service_secret: None,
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
            email: None,
            turnstile: None,
        })
        .unwrap();

        let reg_req: RegisterRequest = serde_json::from_slice(&reg_body).unwrap();
        let reg = register_verified(&svc, &reg_req);
        let reg_json: LoginResponse = serde_json::from_slice(&reg.body).unwrap();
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
            email: Some("player@example.com".to_owned()),
            turnstile: None,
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
            email: None,
            turnstile: None,
        })
        .unwrap();
        let reg = register_verified(&svc, &serde_json::from_slice(&reg_body).unwrap());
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

        // A patch prepared against the same revision cannot change even one field.
        let account = block_on(svc.store().find_account_by_canonical("bot_two"))
            .unwrap()
            .unwrap();
        assert!(
            !block_on(svc.store().apply_profile_patch(
                &account.id,
                &BTreeMap::from([("avatar".to_owned(), "stale".to_owned())]),
                &["settings.audio".to_owned()],
                2,
                clock.now.get(),
            ))
            .unwrap()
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
            email: None,
            turnstile: None,
        })
        .unwrap();
        let reg = register_verified(&svc, &serde_json::from_slice(&reg_body).unwrap());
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
                    turnstile: None,
                })
                .unwrap(),
            )),
        );
        assert_eq!(unknown.status, 401);

        let wrong_body = serde_json::to_vec(&LoginRequest {
            username: "hero_99".to_owned(),
            key: bad_key,
            remember: false,
            turnstile: None,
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
                    turnstile: None,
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
                    turnstile: None,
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

    /// Verifies Turnstile guards `register`, `login`, and `forgot` with 403 `turnstile_failed`
    /// when missing/refused/errored, and forwards `CF-Connecting-IP`.
    // spec: docs/specs/networking/accounts.md#bot-protection
    #[test]
    fn turnstile_guards_register_login_and_forgot() {
        let clock = FakeClock::new(1_700_000_000);
        let turnstile = FakeTurnstile::accepting("valid-token");
        let email = CaptureEmailAdapter::new();
        let svc = make_service_with(&clock, &turnstile, &email, Some(SITE.to_owned())).unwrap();
        let key = derive_client_key_base64url("Guard_1", "super secret pass").unwrap();

        let reg_missing = post_register(&svc, "Guard_1", &key, Some("guard@example.com"), None);
        assert_eq!(reg_missing.status, 403);
        assert_eq!(
            serde_json::from_slice::<ErrorResponse>(&reg_missing.body).unwrap(),
            ErrorResponse {
                error: "turnstile_failed".to_owned(),
            }
        );
        assert_eq!(
            post_register(
                &svc,
                "Guard_1",
                &key,
                Some("guard@example.com"),
                Some("bad")
            )
            .status,
            403
        );
        assert_eq!(
            post_register(
                &svc,
                "Guard_1",
                &key,
                Some("guard@example.com"),
                Some("valid-token")
            )
            .status,
            202
        );

        assert_eq!(post_login(&svc, "Guard_1", &key, None).status, 403);
        // The right key of the still unverified account passes Turnstile and is refused for its e-mail.
        assert_eq!(
            post_login(&svc, "Guard_1", &key, Some("valid-token")).status,
            403
        );
        let guard = block_on(svc.store().find_account_by_canonical("guard_1"))
            .unwrap()
            .unwrap();
        block_on(svc.store().mark_email_verified(&guard.id, 0)).unwrap();
        assert_eq!(
            post_login(&svc, "Guard_1", &key, Some("valid-token")).status,
            200
        );

        assert_eq!(post_forgot(&svc, "Guard_1", "en", None).status, 403);
        assert_eq!(
            post_forgot(&svc, "Guard_1", "en", Some("valid-token")).status,
            202
        );
        assert_eq!(
            turnstile
                .calls
                .borrow()
                .last()
                .unwrap()
                .remote_ip
                .as_deref(),
            Some("203.0.113.42")
        );

        let broken_turnstile = FakeTurnstile::failing_transport();
        let broken_svc = make_service_with(&clock, &broken_turnstile, &email, None).unwrap();
        assert_eq!(
            post_forgot(&broken_svc, "Guard_1", "en", Some("any")).status,
            403
        );
    }

    /// Verifies `POST /api/account/forgot` returns `503 email_unavailable` when disabled, `202 {}`
    /// for unknown users, accounts without e-mail, throttled requests, and adapter send failures.
    // spec: docs/specs/networking/accounts.md#e-mail-adapters
    #[test]
    fn forgot_unavailable_unknown_throttle_and_send_failure() {
        let clock = FakeClock::new(1_700_000_000);
        let disabled_svc = make_service_with(
            &clock,
            DisabledTurnstileVerifier,
            DisabledEmailAdapter,
            None,
        )
        .unwrap();
        let unavail = post_forgot(&disabled_svc, "Anyone", "en", None);
        assert_eq!(unavail.status, 503);
        assert_eq!(
            serde_json::from_slice::<ErrorResponse>(&unavail.body).unwrap(),
            ErrorResponse {
                error: "email_unavailable".to_owned(),
            }
        );

        let email = CaptureEmailAdapter::new();
        let svc = make_service_with(
            &clock,
            DisabledTurnstileVerifier,
            &email,
            Some("https://play.botzin.gg".to_owned()),
        )
        .unwrap();
        let key1 = derive_client_key_base64url("NoMail_1", "super secret pass").unwrap();
        let key2 = derive_client_key_base64url("HasMail_1", "super secret pass").unwrap();

        // `NoMail_1` has no address: an earlier account (before T-531) whose e-mail was cleared.
        let no_mail = register_verified(
            &svc,
            &RegisterRequest {
                username: "NoMail_1".to_owned(),
                key: key1,
                remember: false,
                fields: BTreeMap::new(),
                email: None,
                turnstile: None,
            },
        );
        let no_mail_cookie = cookie_pair(&no_mail).unwrap();
        assert_eq!(put_email(&svc, Some(no_mail_cookie), None).status, 204);
        let reg_mail = post_register(&svc, "HasMail_1", &key2, Some("Player@Example.COM"), None);
        assert_eq!(reg_mail.status, 202);
        assert!(!String::from_utf8_lossy(&reg_mail.body).contains("example.com"));
        email.sent.borrow_mut().clear();

        for user in ["Ghost_99", "NoMail_1"] {
            let resp = post_forgot(&svc, user, "en", None);
            assert_eq!(resp.status, 202);
            assert_eq!(resp.body, b"{}");
        }
        assert!(email.sent.borrow().is_empty());

        let first = post_forgot(&svc, "hasmail_1", "pt-BR", None);
        assert_eq!(first.status, 202);
        assert_eq!(email.sent.borrow().len(), 1);
        let first_msg = email.sent.borrow()[0].clone();
        assert_eq!(first_msg.to, "player@example.com");
        assert!(first_msg.text.contains("https://play.botzin.gg/br/#reset="));
        assert!(first_msg.html.contains("HasMail_1"));
        let first_token = extract_reset_token(&first_msg).unwrap();

        // Within 5 minutes -> 202 {}, throttled.
        clock.advance(RESET_THROTTLE_SECS - 1);
        assert_eq!(post_forgot(&svc, "HasMail_1", "en", None).status, 202);
        assert_eq!(email.sent.borrow().len(), 1);

        // After 5 minutes -> replaces earlier token; adapter failure still returns 202.
        clock.advance(1);
        email.fail_send.set(true);
        assert_eq!(post_forgot(&svc, "HasMail_1", "en", None).status, 202);
        assert_eq!(email.sent.borrow().len(), 2);
        assert_eq!(post_reset_check(&svc, &first_token).status, 410);
    }

    /// Verifies `PUT /api/account/email` (auth, validation, lowercase, clearing) and shared e-mail
    /// addresses across multiple accounts.
    // spec: docs/specs/networking/accounts.md#password-reset
    #[test]
    fn put_email_and_shared_address_rules() {
        let clock = FakeClock::new(1_700_000_000);
        let email = CaptureEmailAdapter::new();
        let svc = make_service_with(
            &clock,
            DisabledTurnstileVerifier,
            &email,
            Some(SITE.to_owned()),
        )
        .unwrap();
        let key1 = derive_client_key_base64url("Mail_1", "old secret pass").unwrap();
        let key2 = derive_client_key_base64url("Mail_2", "other secret pass").unwrap();

        assert_eq!(
            post_register(&svc, "Mail_1", &key1, Some("not-an-email"), None).status,
            400
        );
        let reg1 = register_verified(
            &svc,
            &RegisterRequest {
                username: "Mail_1".to_owned(),
                key: key1,
                remember: false,
                fields: BTreeMap::new(),
                email: None,
                turnstile: None,
            },
        );
        let cookie = cookie_pair(&reg1).unwrap();

        assert_eq!(
            put_email(&svc, None, Some("shared@example.com")).status,
            401
        );
        assert_eq!(
            put_email(&svc, Some(cookie.clone()), Some("bad@localhost")).status,
            400
        );
        assert_eq!(
            put_email(&svc, Some(cookie.clone()), Some("Shared@Example.COM")).status,
            204
        );

        // Second account may share the same e-mail address.
        assert_eq!(
            post_register(&svc, "Mail_2", &key2, Some("shared@example.com"), None).status,
            202
        );

        email.sent.borrow_mut().clear();
        assert_eq!(post_forgot(&svc, "Mail_1", "en", None).status, 202);
        let old_link = extract_reset_token(&email.sent.borrow()[0]).unwrap();
        assert_eq!(post_reset_check(&svc, &old_link).status, 200);

        // Clearing e-mail with null -> 204, subsequent forgot sends no e-mail.
        assert_eq!(put_email(&svc, Some(cookie), None).status, 204);
        assert_eq!(post_reset_check(&svc, &old_link).status, 410);
        email.sent.borrow_mut().clear();
        assert_eq!(post_forgot(&svc, "Mail_1", "en", None).status, 202);
        assert!(email.sent.borrow().is_empty());
    }

    /// Guests can store Markdown verbatim, and invalid feedback leaves the inbox untouched.
    #[test]
    fn anonymous_feedback() {
        let clock = FakeClock::new(42);
        let svc = make_service(&clock).unwrap();
        let send = |body: &[u8]| {
            block_on(svc.handle(&make_req("POST", "/api/account/feedback", None, body))).status
        };
        assert_eq!(send(br#"{"subject":"menu","text":"  *hello*"}"#), 201);
        assert_eq!(send(br#"{"subject":" ","text":"hello"}"#), 400);
        assert_eq!(send(br#"{"subject":"menu"}"#), 400);
        assert_eq!(
            send(br#"{"subject":"menu","text":"hello","settings":[]}"#),
            400
        );
        assert_eq!(
            send(br#"{"subject":"menu","text":"hello","settings":{"audio":{"volume":0}}}"#),
            201
        );
        assert_eq!(
            send(br#"{"subject":"menu","text":"hello","levers":false}"#),
            400
        );
        assert_eq!(
            send(br#"{"subject":"menu","text":"hello","levers":{"light":2}}"#),
            201
        );
        assert_eq!(
            send(br#"{"subject":"menu","text":"hello","settings":{},"levers":{}}"#),
            201
        );
        let rows = block_on(
            svc.store()
                .executor()
                .query_all("SELECT * FROM feedback ORDER BY id", &[]),
        )
        .unwrap();
        assert_eq!(rows.len(), 4);
        assert_eq!(rows[0].get_text("text").unwrap(), "  *hello*");
        assert_eq!(rows[0].get_i64("created_at").unwrap(), 42);
        assert_eq!(rows[0].get_optional_text("settings").unwrap(), None);
        assert_eq!(
            rows[1].get_text("settings").unwrap(),
            r#"{"audio":{"volume":0}}"#
        );
        assert_eq!(rows[0].get_optional_text("levers").unwrap(), None);
        assert_eq!(rows[1].get_optional_text("levers").unwrap(), None);
        assert_eq!(rows[2].get_optional_text("settings").unwrap(), None);
        assert_eq!(rows[2].get_text("levers").unwrap(), r#"{"light":2}"#);
        assert_eq!(rows[3].get_text("settings").unwrap(), "{}");
        assert_eq!(rows[3].get_text("levers").unwrap(), "{}");
        assert_eq!(rows[0].columns.len(), 7);
    }

    /// Only bounded JPEGs are accepted, with the original bytes stored separately from settings.
    #[test]
    fn feedback_screenshot() {
        let clock = FakeClock::new(42);
        let svc = make_service(&clock).unwrap();
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new(&mut jpeg)
            .encode(&[0, 0, 0], 1, 1, image::ExtendedColorType::Rgb8)
            .unwrap();
        let send = |url: &str| {
            let body = serde_json::to_vec(
                &serde_json::json!({"subject":"HUD","text":"hello","screenshot":url}),
            )
            .unwrap();
            block_on(svc.handle(&make_req("POST", "/api/account/feedback", None, &body))).status
        };
        let data_url = |bytes: &[u8]| format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes));
        assert_eq!(send("data:image/png;base64,AAAA"), 400);
        assert_eq!(send("data:image/jpeg;base64,invalid!"), 400);
        assert_eq!(send(&data_url(&[0xff, 0xd8, 0xff, 0xd9])), 400);
        assert_eq!(send(&data_url(&vec![0; MAX_SCREENSHOT_BYTES + 1])), 400);
        assert_eq!(send(&data_url(&jpeg)), 201);
        let rows = block_on(
            svc.store()
                .executor()
                .query_all("SELECT screenshot FROM feedback", &[]),
        )
        .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].get_blob("screenshot").unwrap(), jpeg);
    }

    /// Larger profile-bearing requests are bounded separately from ordinary login bodies.
    #[test]
    fn request_body_limit_depends_on_route() {
        let clock = FakeClock::new(0);
        let svc = make_service(&clock).unwrap();
        for (path, limit) in [
            ("/api/account/login", 64 * 1024),
            ("/api/account/register", 1024 * 1024),
            ("/api/account/feedback", 1024 * 1024),
            ("/api/account/profile", 1024 * 1024),
            ("/internal/progression/commit", 1024 * 1024),
        ] {
            let mut req = make_req("POST", path, None, &[]);
            req.body.resize(limit, 0);
            assert_ne!(block_on(svc.handle(&req)).status, 413);
            req.body.push(0);
            assert_eq!(block_on(svc.handle(&req)).status, 413);
        }
    }

    /// A failed session deletion returns a retryable response and leaves the cookie in place.
    #[test]
    fn logout_reports_storage_failure() {
        let clock = FakeClock::new(0);
        let svc = make_service(&clock).unwrap();
        let token = generate_session_token(&[0; ID_RANDOM_LEN], &[1; SESSION_SECRET_LEN]);
        let _ = block_on(svc.store().executor().execute("DROP TABLE sessions", &[])).unwrap();
        let cookie = format!("botzin_session={}", token.token);
        let response =
            block_on(svc.handle(&make_req("POST", "/api/account/logout", Some(cookie), &[])));
        assert_eq!(response.status, 503);
        assert!(set_cookie(&response).is_none());
    }

    /// Late login failures cannot reopen an active lock or inherit the count of an expired lock.
    #[test]
    fn throttle_increments_use_the_live_row() {
        let clock = FakeClock::new(0);
        let svc = make_service(&clock).unwrap();
        let store = svc.store();
        for now in [10, 10, 10, 11] {
            block_on(store.increment_login_throttle("user", now, 3, 30)).unwrap();
        }
        let locked = block_on(store.get_login_throttle("user")).unwrap().unwrap();
        assert_eq!((locked.failed_attempts, locked.locked_until), (3, 40));
        block_on(store.increment_login_throttle("user", 40, 3, 30)).unwrap();
        let fresh = block_on(store.get_login_throttle("user")).unwrap().unwrap();
        assert_eq!((fresh.failed_attempts, fresh.locked_until), (1, 0));
    }

    /// Every image in a delivered message uses the configured CDN and the published art pin.
    fn assert_cdn_art(html: &str) {
        for name in ["logo", "mascot", "steel", "backdrop"] {
            assert!(html.contains(&format!(
                "https://cdn.example/botzin/email/{}/{name}.png",
                crate::email::assets::CDN_VERSION
            )));
        }
        assert!(!html.contains("/api/account/email/"));
    }

    /// Verifies full password reset flow: `reset/check`, `reset` drops all sessions, single use,
    /// new password login, and 30-minute token expiry.
    // spec: docs/specs/networking/accounts.md#password-reset
    #[test]
    fn password_reset_check_single_use_sessions_and_expiry() {
        let clock = FakeClock::new(1_700_000_000);
        let email = CaptureEmailAdapter::new();
        let svc = make_service_with(
            &clock,
            DisabledTurnstileVerifier,
            &email,
            Some("https://botzin.example".to_owned()),
        )
        .unwrap()
        .with_assets_base(Some("https://cdn.example/botzin/assets/".to_owned()));
        let old_key = derive_client_key_base64url("Reset_1", "old secret pass").unwrap();
        let new_key = derive_client_key_base64url("Reset_1", "new secret pass").unwrap();

        let reg = register_verified(
            &svc,
            &RegisterRequest {
                username: "Reset_1".to_owned(),
                key: old_key.clone(),
                remember: false,
                fields: BTreeMap::new(),
                email: Some("reset@example.com".to_owned()),
                turnstile: None,
            },
        );
        let session_a = cookie_pair(&reg).unwrap();
        let session_b = cookie_pair(&post_login(&svc, "Reset_1", &old_key, None)).unwrap();

        email.sent.borrow_mut().clear();
        // The link's site is `ACCOUNT_SITE_URL`.
        assert_eq!(post_forgot(&svc, "Reset_1", "en", None).status, 202);
        let msg = email.sent.borrow()[0].clone();
        assert!(msg.text.contains("https://botzin.example/en/#reset="));
        assert_cdn_art(&msg.html);
        let token = extract_reset_token(&msg).unwrap();

        let check = post_reset_check(&svc, &token);
        assert_eq!(check.status, 200);
        assert_eq!(
            serde_json::from_slice::<ResetCheckResponse>(&check.body).unwrap(),
            ResetCheckResponse {
                username: "Reset_1".to_owned(),
            }
        );

        let stale = block_on(svc.lookup_valid_reset(&token)).unwrap();
        let mut replacement = stale.clone();
        replacement.token_hash = sha256(&[17; RESET_TOKEN_LEN]);
        assert!(
            block_on(svc.store().save_password_reset_and_throttle(
                &replacement,
                clock.now.get(),
                "reset@example.com"
            ))
            .unwrap()
        );
        let spend_stale = || {
            block_on(svc.store().complete_password_reset(
                &stale,
                &[0; USER_SALT_LEN],
                &[0; 32],
                CURRENT_KDF_VERSION,
                clock.now.get(),
            ))
            .unwrap()
        };
        assert!(!spend_stale());
        let token = URL_SAFE_NO_PAD.encode([17; RESET_TOKEN_LEN]);
        assert_eq!(post_reset_check(&svc, &token).status, 200);
        // Complete reset -> 204; reuse -> 410 reset_expired.
        assert_eq!(post_reset(&svc, &token, &new_key).status, 204);
        assert!(
            !block_on(svc.store().complete_password_reset(
                &replacement,
                &[0; USER_SALT_LEN],
                &[0; 32],
                CURRENT_KDF_VERSION,
                clock.now.get()
            ))
            .unwrap()
        );
        let reuse = post_reset(&svc, &token, &new_key);
        assert_eq!(reuse.status, 410);
        assert_eq!(
            serde_json::from_slice::<ErrorResponse>(&reuse.body).unwrap(),
            ErrorResponse {
                error: "reset_expired".to_owned(),
            }
        );

        // All sessions dropped; old key fails, new key logs in.
        for cookie in [session_a, session_b] {
            let req = make_req("GET", "/api/account/session", Some(cookie), &[]);
            assert_eq!(block_on(svc.handle(&req)).status, 401);
        }
        assert_eq!(post_login(&svc, "Reset_1", &old_key, None).status, 401);
        assert_eq!(post_login(&svc, "Reset_1", &new_key, None).status, 200);

        // Token expires after 30 minutes -> 410 on check and reset.
        clock.advance(RESET_THROTTLE_SECS);
        let _ = post_forgot(&svc, "Reset_1", "en", None);
        let expiring = extract_reset_token(email.sent.borrow().last().unwrap()).unwrap();
        clock.advance(RESET_TOKEN_EXPIRY_SECS);
        assert_eq!(post_reset_check(&svc, &expiring).status, 410);
        assert_eq!(post_reset(&svc, &expiring, &new_key).status, 410);
    }
}
