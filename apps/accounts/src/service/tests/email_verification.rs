//! E-mail verification cases (`T-531`).
//! spec: docs/specs/networking/accounts.md#e-mail-verification
#![expect(
    clippy::unwrap_used,
    reason = "helpers of the test module, which clippy's cfg(test) detection misses behind all(test, ...)"
)]

use std::fmt::Write as _;

use serde_json::{Value, json};

use super::*;

/// The service type of these cases: a capturing e-mail adapter and no Turnstile.
type MailService<'a> = AccountService<
    RusqliteExecutor,
    &'a FakeClock,
    SystemEntropy,
    DisabledTurnstileVerifier,
    &'a CaptureEmailAdapter,
>;

/// A service over a fresh database whose mail goes to `email`.
fn service<'a>(clock: &'a FakeClock, email: &'a CaptureEmailAdapter) -> MailService<'a> {
    make_service_with(
        clock,
        DisabledTurnstileVerifier,
        email,
        Some(SITE.to_owned()),
    )
    .unwrap()
}

/// The client key of `name` with a fixed password.
fn key_of(name: &str) -> String {
    derive_client_key_base64url(name, "super secret pass").unwrap()
}

/// Posts a `register` body built from raw JSON values, so a case can send any e-mail or locale.
fn register(
    svc: &MailService<'_>,
    name: &str,
    email: &Value,
    remember: bool,
    locale: &str,
) -> HttpResponse {
    let body = json!({
        "username": name,
        "key": key_of(name),
        "remember": remember,
        "fields": { "avatar": "{\"bot\":17}" },
        "email": email,
        "locale": locale,
    });
    send_json(svc, "POST", "/api/account/register", None, &body)
}

/// Registers `name` with a valid address.
fn register_ok(svc: &MailService<'_>, name: &str) -> HttpResponse {
    register(svc, name, &json!("player@example.com"), false, "en")
}

/// Posts a `login` body with the right key of `name` and `locale`.
fn login(svc: &MailService<'_>, name: &str, locale: &str) -> HttpResponse {
    let body =
        json!({ "username": name, "key": key_of(name), "remember": false, "locale": locale });
    send_json(svc, "POST", "/api/account/login", None, &body)
}

/// Posts a `verify` body.
fn verify(svc: &MailService<'_>, token: &str) -> HttpResponse {
    send_json(
        svc,
        "POST",
        "/api/account/verify",
        None,
        &json!({ "token": token }),
    )
}

/// The error code of a response body.
fn error_of(resp: &HttpResponse) -> String {
    serde_json::from_slice::<ErrorResponse>(&resp.body)
        .unwrap()
        .error
}

/// The verification token in the link of a captured message.
fn token_of(message: &OutgoingEmail) -> String {
    let link = extract_action_link(&message.text).unwrap();
    link.split_once("#verify=").unwrap().1.to_owned()
}

/// The `n`-th captured message.
fn sent(email: &CaptureEmailAdapter, n: usize) -> OutgoingEmail {
    email.sent.borrow().get(n).cloned().unwrap()
}

/// A missing or malformed `email` answers 400 `invalid_email`, including header-injection attempts.
#[test]
fn register_refuses_a_missing_or_bad_email() {
    let clock = FakeClock::new(1_700_000_000);
    let email = CaptureEmailAdapter::new();
    let svc = service(&clock, &email);

    let bad = [
        Value::Null,
        json!(""),
        json!("not-an-email"),
        json!("a@localhost"),
        json!("a@b.co\r\nBcc: x@y.z"),
        json!("a@b.co%0d%0aBcc: x@y.z"),
        json!("a@b.co\nBcc:x@y.z"),
        json!("a@b.co\u{1}"),
        json!("a b@c.co"),
        json!("a,b@c.co"),
        json!("<a@b.co>"),
        json!("a\"@b.co"),
        json!("a@b@c.co"),
        json!(format!("{}@example.com", "a".repeat(250))),
    ];
    for value in &bad {
        let resp = register(&svc, "Mail_1", value, false, "en");
        assert_eq!(resp.status, 400, "{value}");
        assert_eq!(error_of(&resp), "invalid_email", "{value}");
    }
    // A body without the field at all.
    let body = json!({ "username": "Mail_1", "key": key_of("Mail_1") });
    let missing = send_json(&svc, "POST", "/api/account/register", None, &body);
    assert_eq!(
        (missing.status, error_of(&missing).as_str()),
        (400, "invalid_email")
    );

    assert!(email.sent.borrow().is_empty());
    assert!(
        block_on(svc.store().find_account_by_canonical("mail_1"))
            .unwrap()
            .is_none()
    );
}

/// `register` answers 202 with no cookie, stores the address lowercase and sends one message whose link
/// carries the token, which is 32 random bytes of which only the hash is stored.
#[test]
fn register_answers_202_without_cookie_and_sends_one_link() {
    let clock = FakeClock::new(1_700_000_000);
    let email = CaptureEmailAdapter::new();
    let svc = service(&clock, &email)
        .with_assets_base(Some("https://cdn.example/botzin/assets".to_owned()));

    let resp = register(&svc, "Bot_One", &json!("Player@Example.COM"), false, "br");
    assert_eq!(resp.status, 202);
    assert!(set_cookie(&resp).is_none());
    assert_eq!(resp.body, br#"{"username":"Bot_One"}"#);

    assert_eq!(email.sent.borrow().len(), 1);
    let message = sent(&email, 0);
    assert_eq!(message.to, "player@example.com");
    let token = token_of(&message);
    assert_eq!(token.len(), VERIFY_TOKEN_TEXT_LEN);
    assert!(message.text.contains(&format!("{SITE}/br/#verify={token}")));
    assert!(message.html.contains(&format!("{SITE}/br/#verify={token}")));
    assert!(message.html.contains("Bot_One"));
    assert_cdn_art(&message.html);

    let account = block_on(svc.store().find_account_by_canonical("bot_one"))
        .unwrap()
        .unwrap();
    assert_eq!(account.email.as_deref(), Some("player@example.com"));
    assert_eq!(account.email_verified_at, None);
    let bytes: [u8; VERIFY_TOKEN_LEN] = URL_SAFE_NO_PAD.decode(&token).unwrap().try_into().unwrap();
    let row = block_on(svc.store().find_email_verification_by_account(&account.id))
        .unwrap()
        .unwrap();
    assert_eq!(row.token_hash, sha256(&bytes));
    assert_eq!(row.expires_at, 1_700_000_000 + VERIFY_TOKEN_EXPIRY_SECS);

    // Two accounts never share a token.
    let _ = register_ok(&svc, "Bot_Two");
    assert_ne!(token_of(&sent(&email, 1)), token);
}

/// Without an e-mail adapter `register` answers 503 `email_unavailable` and creates nothing.
#[test]
fn register_without_an_email_adapter_creates_nothing() {
    let clock = FakeClock::new(1_700_000_000);
    let svc = make_service_with(
        &clock,
        DisabledTurnstileVerifier,
        DisabledEmailAdapter,
        Some(SITE.to_owned()),
    )
    .unwrap();
    let body = json!({ "username": "Bot_One", "key": key_of("Bot_One"), "email": "a@b.co" });
    let resp = send_json(&svc, "POST", "/api/account/register", None, &body);
    assert_eq!(
        (resp.status, error_of(&resp).as_str()),
        (503, "email_unavailable")
    );
    assert!(
        block_on(svc.store().find_account_by_canonical("bot_one"))
            .unwrap()
            .is_none()
    );
}

/// `login` before verifying answers 403 `email_unverified` with no cookie and sends the link again at most
/// once in 5 minutes; a wrong key answers 401 and sends nothing.
#[test]
fn login_before_verifying_is_refused_and_resends_once_in_five_minutes() {
    let clock = FakeClock::new(1_700_000_000);
    let email = CaptureEmailAdapter::new();
    let svc = service(&clock, &email);
    let _ = register_ok(&svc, "Bot_One");
    assert_eq!(email.sent.borrow().len(), 1);

    let first = login(&svc, "Bot_One", "en");
    assert_eq!(first.status, 403);
    assert_eq!(error_of(&first), "email_unverified");
    assert!(set_cookie(&first).is_none());
    // The registration's message went out less than 5 minutes ago.
    assert_eq!(email.sent.borrow().len(), 1);

    clock.advance(VERIFY_THROTTLE_SECS - 1);
    let _ = login(&svc, "Bot_One", "en");
    assert_eq!(email.sent.borrow().len(), 1);

    clock.advance(1);
    let again = login(&svc, "Bot_One", "br");
    assert_eq!(
        (again.status, error_of(&again).as_str()),
        (403, "email_unverified")
    );
    assert_eq!(email.sent.borrow().len(), 2);
    assert!(sent(&email, 1).text.contains("/br/#verify="));
    let _ = login(&svc, "Bot_One", "en");
    assert_eq!(email.sent.borrow().len(), 2);

    // The new link replaces the earlier one.
    assert_eq!(verify(&svc, &token_of(&sent(&email, 0))).status, 410);

    // A wrong key is a plain 401 and reveals nothing about the account.
    clock.advance(VERIFY_THROTTLE_SECS);
    let wrong = json!({ "username": "Bot_One", "key": key_of("Other_1"), "remember": false });
    let resp = send_json(&svc, "POST", "/api/account/login", None, &wrong);
    assert_eq!(
        (resp.status, error_of(&resp).as_str()),
        (401, "invalid_credentials")
    );
    assert_eq!(email.sent.borrow().len(), 2);
}

/// `verify` answers 200 with the cookie, the fields and the registration's `remember`; then `login` works.
#[test]
fn verify_logs_in_with_the_fields_and_the_registered_remember() {
    let clock = FakeClock::new(1_700_000_000);
    let email = CaptureEmailAdapter::new();
    let svc = service(&clock, &email);
    let _ = register(&svc, "Bot_One", &json!("a@b.co"), true, "en");
    let token = token_of(&sent(&email, 0));

    let resp = verify(&svc, &token);
    assert_eq!(resp.status, 200);
    let body: LoginResponse = serde_json::from_slice(&resp.body).unwrap();
    assert_eq!(body.username, "Bot_One");
    assert_eq!(
        body.fields.get("avatar").map(String::as_str),
        Some("{\"bot\":17}")
    );
    assert_eq!(body.revision, 1);
    let cookie = set_cookie(&resp).unwrap();
    assert!(cookie.contains("Max-Age=34560000"), "{cookie}");

    let session = block_on(svc.handle(&make_req(
        "GET",
        "/api/account/session",
        cookie_pair(&resp),
        &[],
    )));
    assert_eq!(session.status, 200);
    let account = block_on(svc.store().find_account_by_canonical("bot_one"))
        .unwrap()
        .unwrap();
    assert_eq!(account.email_verified_at, Some(1_700_000_000));
    assert!(
        block_on(svc.store().find_email_verification_by_account(&account.id))
            .unwrap()
            .is_none()
    );

    assert_eq!(login(&svc, "Bot_One", "en").status, 200);
}

/// A malformed token, a token one character off, a reset token, a replayed token and an expired one all
/// answer 410 `verify_expired`; a token never verifies another account.
#[test]
fn verify_refuses_forged_replayed_and_expired_tokens() {
    let clock = FakeClock::new(1_700_000_000);
    let email = CaptureEmailAdapter::new();
    let svc = service(&clock, &email);
    let _ = register_ok(&svc, "Bot_One");
    let _ = register_ok(&svc, "Bot_Two");
    let token_one = token_of(&sent(&email, 0));
    let token_two = token_of(&sent(&email, 1));

    let mut off = token_one.clone().into_bytes();
    off[10] = if off[10] == b'A' { b'B' } else { b'A' };
    let off = String::from_utf8(off).unwrap();
    let padded = format!("{token_one}=");
    let long = format!("{token_one}A");
    let short = token_one.chars().take(42).collect::<String>();
    let standard_alphabet = token_one.replace('-', "+").replace('_', "/");
    for bad in [
        "",
        "x",
        "!!!!",
        off.as_str(),
        padded.as_str(),
        long.as_str(),
        short.as_str(),
        "%0d%0a",
        "ééééééééééééééééééééééééééééééééééééééééééé",
    ] {
        assert_eq!(verify(&svc, bad).status, 410, "{bad}");
    }
    if standard_alphabet != token_one {
        assert_eq!(verify(&svc, &standard_alphabet).status, 410);
    }

    // A password-reset token never passes `verify`.
    let unverified_reset = block_on(svc.store().find_account_by_canonical("bot_one"))
        .unwrap()
        .unwrap();
    let reset_token = [7u8; RESET_TOKEN_LEN];
    assert!(
        block_on(svc.store().save_password_reset_and_throttle(
            &PasswordResetRow {
                account_id: unverified_reset.id,
                token_hash: sha256(&reset_token),
                expires_at: 1_700_001_800,
                created_at: 1_700_000_000,
            },
            1_700_000_000,
            unverified_reset.email.as_deref().unwrap(),
        ))
        .unwrap()
    );
    assert_eq!(
        verify(&svc, &URL_SAFE_NO_PAD.encode(reset_token)).status,
        410
    );
    // ... and a verification token never passes `reset`.
    let reset = send_json(
        &svc,
        "POST",
        "/api/account/reset",
        None,
        &json!({ "token": token_one, "key": key_of("Bot_One") }),
    );
    assert_eq!(
        (reset.status, error_of(&reset).as_str()),
        (410, "reset_expired")
    );

    // A token verifies only its own account.
    assert_eq!(verify(&svc, &token_one).status, 200);
    assert_eq!(login(&svc, "Bot_Two", "en").status, 403);
    // Replay: the token is spent.
    let replay = verify(&svc, &token_one);
    assert_eq!(
        (replay.status, error_of(&replay).as_str()),
        (410, "verify_expired")
    );
    assert!(set_cookie(&replay).is_none());

    // Expired: 24 hours after it was sent.
    clock.advance(VERIFY_TOKEN_EXPIRY_SECS);
    let expired = verify(&svc, &token_two);
    assert_eq!(
        (expired.status, error_of(&expired).as_str()),
        (410, "verify_expired")
    );
    assert_eq!(login(&svc, "Bot_Two", "en").status, 403);
}

/// The token is read and spent by one statement, so a second claim of it finds nothing.
#[test]
fn a_token_is_claimed_by_one_statement_only() {
    let clock = FakeClock::new(1_700_000_000);
    let email = CaptureEmailAdapter::new();
    let svc = service(&clock, &email);
    let _ = register_ok(&svc, "Bot_One");
    let bytes: [u8; VERIFY_TOKEN_LEN] = URL_SAFE_NO_PAD
        .decode(token_of(&sent(&email, 0)))
        .unwrap()
        .try_into()
        .unwrap();
    let hash = sha256(&bytes);

    let first = block_on(svc.store().claim_email_verification(&hash, 1_700_000_001)).unwrap();
    let second = block_on(svc.store().claim_email_verification(&hash, 1_700_000_001)).unwrap();
    assert!(first.is_some());
    assert!(second.is_none());
}

/// A registration that arrives between the two statements of `verify` cannot take the name: the account is
/// verified before its link is spent, so it is never unverified without a live link. A hash no live link
/// has verifies nothing.
#[test]
fn a_registration_between_verifying_and_spending_cannot_take_the_name() {
    let clock = FakeClock::new(1_700_000_000);
    let email = CaptureEmailAdapter::new();
    let svc = service(&clock, &email);
    let _ = register_ok(&svc, "Bot_One");
    let token = token_of(&sent(&email, 0));
    let bytes: [u8; VERIFY_TOKEN_LEN] = URL_SAFE_NO_PAD.decode(&token).unwrap().try_into().unwrap();

    block_on(
        svc.store()
            .mark_email_verified_by_token(&sha256(&[0u8; VERIFY_TOKEN_LEN]), 1_700_000_001),
    )
    .unwrap();
    assert_eq!(login(&svc, "Bot_One", "en").status, 403);

    // The first statement of `verify`, then the rival registration, then the whole `verify`.
    block_on(
        svc.store()
            .mark_email_verified_by_token(&sha256(&bytes), 1_700_000_001),
    )
    .unwrap();
    assert_eq!(register_ok(&svc, "Bot_One").status, 409);
    let resp = verify(&svc, &token);
    assert_eq!(resp.status, 200);
    assert_eq!(login(&svc, "Bot_One", "en").status, 200);
}

/// A taken name whose unverified account's link expired can be registered again; a live one stays taken.
#[test]
fn an_expired_unverified_account_frees_its_name() {
    let clock = FakeClock::new(1_700_000_000);
    let email = CaptureEmailAdapter::new();
    let svc = service(&clock, &email);
    assert_eq!(register_ok(&svc, "Bot_One").status, 202);

    clock.advance(VERIFY_TOKEN_EXPIRY_SECS - 1);
    let taken = register_ok(&svc, "bot_one");
    assert_eq!(
        (taken.status, error_of(&taken).as_str()),
        (409, "username_taken")
    );

    clock.advance(1);
    let old_token = token_of(&sent(&email, 0));
    assert_eq!(
        register(&svc, "bot_one", &json!("new@example.com"), false, "en").status,
        202
    );
    let account = block_on(svc.store().find_account_by_canonical("bot_one"))
        .unwrap()
        .unwrap();
    assert_eq!(account.email.as_deref(), Some("new@example.com"));
    assert_eq!(account.username_display, "bot_one");

    // The earlier link is gone with its account.
    assert_eq!(verify(&svc, &old_token).status, 410);
    assert_eq!(verify(&svc, &token_of(&sent(&email, 1))).status, 200);

    // A verified account never frees its name.
    clock.advance(10 * VERIFY_TOKEN_EXPIRY_SECS);
    assert_eq!(register_ok(&svc, "BOT_ONE").status, 409);
}

/// An account from before the migration `0004` logs in: it counts as verified, with or without an address.
#[test]
fn an_account_from_before_the_migration_logs_in() {
    let root = std::env::temp_dir().join(format!("botzin-t531-{}", std::process::id()));
    let migrations = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    let (before, after) = (root.join("before"), root.join("after"));
    std::fs::create_dir_all(&before).unwrap();
    std::fs::create_dir_all(&after).unwrap();
    for entry in std::fs::read_dir(&migrations).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_owned();
        let dir = if name.to_string_lossy().starts_with("0004") {
            &after
        } else {
            &before
        };
        let _ = std::fs::copy(&path, dir.join(name)).unwrap();
    }

    let exec = RusqliteExecutor::open_in_memory_with_migrations(&before).unwrap();
    let pepper = resolve_pepper(Some("test-pepper-secret"), None).unwrap();
    let client_key = decode_client_key(&key_of("Old_One")).unwrap();
    let salt = [3u8; USER_SALT_LEN];
    let hash = hash_client_key(&pepper, &salt, &client_key);
    let hex = |bytes: &[u8]| {
        bytes.iter().fold(String::new(), |mut out, b| {
            let _ = write!(out, "{b:02x}");
            out
        })
    };
    let insert = format!(
        "INSERT INTO accounts (id, username_canonical, username_display, password_salt, password_hash, \
         kdf_version, profile_revision, created_at, email) VALUES ('legacy1', 'old_one', 'Old_One', \
         X'{}', X'{}', 1, 0, 1600000000, NULL)",
        hex(&salt),
        hex(&hash)
    );
    let _ = block_on(exec.execute(&insert, &[])).unwrap();
    exec.apply_migrations(&after).unwrap();
    std::fs::remove_dir_all(&root).unwrap();

    let clock = FakeClock::new(1_700_000_000);
    let svc = AccountService::new(
        SqlAccountStore::new(exec),
        pepper,
        &clock,
        SystemEntropy,
        DisabledTurnstileVerifier,
        DisabledEmailAdapter,
        Some(SITE.to_owned()),
    );
    let account = block_on(svc.store().find_account_by_canonical("old_one"))
        .unwrap()
        .unwrap();
    assert_eq!(account.email_verified_at, Some(1_600_000_000));
    assert_eq!(account.email, None);

    let body = json!({ "username": "Old_One", "key": key_of("Old_One"), "remember": false });
    let resp = send_json(&svc, "POST", "/api/account/login", None, &body);
    assert_eq!(resp.status, 200);
    assert!(set_cookie(&resp).is_some());
}

/// A completed password reset verifies the account and spends its verification link.
#[test]
fn a_completed_password_reset_verifies_the_account() {
    let clock = FakeClock::new(1_700_000_000);
    let email = CaptureEmailAdapter::new();
    let svc = service(&clock, &email);
    let _ = register_ok(&svc, "Bot_One");
    let link_token = token_of(&sent(&email, 0));
    assert_eq!(login(&svc, "Bot_One", "en").status, 403);

    assert_eq!(post_forgot(&svc, "Bot_One", "en", None).status, 202);
    let reset_token = extract_reset_token(&sent(&email, 1)).unwrap();
    let new_key = derive_client_key_base64url("Bot_One", "new secret pass").unwrap();
    assert_eq!(post_reset(&svc, &reset_token, &new_key).status, 204);

    assert_eq!(post_login(&svc, "Bot_One", &new_key, None).status, 200);
    assert_eq!(verify(&svc, &link_token).status, 410);
}

/// `locale` is `en` or `br`, anything else becomes `en`, and it is never copied into the link or a header.
#[test]
fn locale_never_reaches_the_link_or_a_header() {
    let clock = FakeClock::new(1_700_000_000);
    let email = CaptureEmailAdapter::new();
    let svc = service(&clock, &email);
    let hostile = "en\r\nBcc: x@y.z";
    for (n, (name, locale, segment)) in [
        ("Loc_1", hostile, "en"),
        ("Loc_2", "fr", "en"),
        ("Loc_3", "", "en"),
        ("Loc_4", "pt-BR", "br"),
        ("Loc_5", "br", "br"),
    ]
    .into_iter()
    .enumerate()
    {
        let resp = register(&svc, name, &json!("a@b.co"), false, locale);
        assert_eq!(resp.status, 202);
        let message = sent(&email, n);
        let token = token_of(&message);
        assert_eq!(
            extract_action_link(&message.text).unwrap(),
            format!("{SITE}/{segment}/#verify={token}")
        );
        assert!(!message.subject.contains(['\r', '\n']));
        assert!(!message.html.contains("Bcc"));
        assert!(
            resp.headers
                .iter()
                .all(|(k, v)| !v.contains(['\r', '\n']) && !k.contains(['\r', '\n']))
        );
    }
}

/// The link's site is `ACCOUNT_SITE_URL`; without it only a loopback request origin is used, so a forged
/// `Host` with a matching `Origin` never puts another site in a mailed link (reset and verify alike).
#[test]
fn a_forged_origin_never_reaches_a_mailed_link() {
    let clock = FakeClock::new(1_700_000_000);
    let email = CaptureEmailAdapter::new();
    let svc = make_service_with(&clock, DisabledTurnstileVerifier, &email, None).unwrap();
    let forged = |path: &str, body: &Value| {
        let mut req = make_req("POST", path, None, &serde_json::to_vec(body).unwrap());
        req.request_origin = "https://evil.example".to_owned();
        req.origin = Some("https://evil.example".to_owned());
        block_on(svc.handle(&req))
    };
    let reg = json!({ "username": "Bot_One", "key": key_of("Bot_One"), "email": "a@b.co" });
    let resp = forged("/api/account/register", &reg);
    assert_eq!(
        (resp.status, error_of(&resp).as_str()),
        (503, "email_unavailable")
    );
    let resp = forged(
        "/api/account/forgot",
        &json!({ "username": "Bot_One", "locale": "en" }),
    );
    assert_eq!(
        (resp.status, error_of(&resp).as_str()),
        (503, "email_unavailable")
    );
    assert!(email.sent.borrow().is_empty());
    assert!(
        block_on(svc.store().find_account_by_canonical("bot_one"))
            .unwrap()
            .is_none()
    );

    // Local development: a loopback origin is allowed.
    let mut local = make_req(
        "POST",
        "/api/account/register",
        None,
        &serde_json::to_vec(&reg).unwrap(),
    );
    local.request_origin = "http://127.0.0.1:4321".to_owned();
    local.origin = Some("http://127.0.0.1:4321".to_owned());
    assert_eq!(block_on(svc.handle(&local)).status, 202);
    assert!(
        sent(&email, 0)
            .text
            .contains("http://127.0.0.1:4321/en/#verify=")
    );

    assert!(is_loopback_origin("http://localhost:4321"));
    assert!(is_loopback_origin("http://[::1]:4321"));
    for origin in [
        "https://evil.example",
        "http://127.0.0.1.evil.example",
        "http://localhost.evil.example",
        "",
        "javascript:alert(1)",
    ] {
        assert!(!is_loopback_origin(origin), "{origin}");
    }
}
