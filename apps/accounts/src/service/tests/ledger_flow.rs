//! Ledger, ranking, internal-route and seat-ticket cases (`T-525`, `ADR 0062`).
//! spec: docs/specs/networking/accounts.md#progression
#![expect(
    clippy::unwrap_used,
    reason = "helpers of the test module, which clippy's cfg(test) detection misses behind all(test, ...)"
)]

use serde_json::{Value, json};

use super::*;
use crate::ledger::AwardState;
use crate::ticket::{SEAT_TICKET_TTL_SECS, TicketError, verify_seat_ticket};

/// Service secret of the test service.
const SECRET: &[u8] = b"test-service-secret";
/// First fixed match end time.
const T0: i64 = 1_700_000_000;

/// A test service with the service secret set.
fn service(clock: &FakeClock) -> DefaultTestService<'_> {
    make_service(clock)
        .unwrap()
        .with_service_secret(Some(SECRET.to_vec()))
}

/// Registers `name`, returning its account id and session cookie.
fn account(svc: &DefaultTestService<'_>, name: &str) -> (String, String) {
    let key = derive_client_key_base64url(name, "super secret pass").unwrap();
    let resp = register_verified(
        svc,
        &RegisterRequest {
            username: name.to_owned(),
            key: key.clone(),
            remember: false,
            fields: BTreeMap::new(),
            email: None,
            turnstile: None,
        },
    );
    let cookie = cookie_pair(&resp).unwrap();
    let row = block_on(svc.store().find_account_by_canonical(&name.to_lowercase()))
        .unwrap()
        .unwrap();
    (row.id, cookie)
}

/// Calls an internal route with `secret`.
fn internal(
    svc: &DefaultTestService<'_>,
    path: &str,
    secret: Option<&str>,
    body: &Value,
) -> HttpResponse {
    let mut req = make_req("POST", path, None, &serde_json::to_vec(body).unwrap());
    req.origin = None;
    req.sec_fetch_site = None;
    req.service_secret = secret.map(str::to_owned);
    block_on(svc.handle(&req))
}

/// Calls an internal route with the right secret and parses the JSON answer.
fn ok(svc: &DefaultTestService<'_>, path: &str, body: &Value) -> Value {
    let resp = internal(svc, path, Some(std::str::from_utf8(SECRET).unwrap()), body);
    assert_eq!(
        resp.status,
        200,
        "{path}: {}",
        String::from_utf8_lossy(&resp.body)
    );
    serde_json::from_slice(&resp.body).unwrap()
}

/// The awards body of one match.
fn awards(match_id: &str, ended_at: i64, rows: &[(&str, i64, i64)]) -> Value {
    json!({
        "matchId": match_id,
        "endedAt": ended_at,
        "awards": rows
            .iter()
            .map(|(id, bonus, credits)| json!({"accountId": id, "bonus": bonus, "credits": credits}))
            .collect::<Vec<_>>(),
    })
}

/// `GET /api/account/progression` for a session.
fn progression(svc: &DefaultTestService<'_>, cookie: &str) -> Value {
    let resp = block_on(svc.handle(&make_req(
        "GET",
        "/api/account/progression",
        Some(cookie.to_owned()),
        b"",
    )));
    assert_eq!(resp.status, 200);
    serde_json::from_slice(&resp.body).unwrap()
}

/// `GET /api/account/ranking?offset=` as JSON.
fn ranking(svc: &DefaultTestService<'_>, offset: u64) -> Value {
    let mut req = make_req("GET", "/api/account/ranking", None, b"");
    req.query = format!("offset={offset}");
    let resp = block_on(svc.handle(&req));
    assert_eq!(resp.status, 200);
    serde_json::from_slice(&resp.body).unwrap()
}

/// Commits one account's award in its own match.
fn commit_one(svc: &DefaultTestService<'_>, match_id: &str, ended_at: i64, id: &str, bonus: i64) {
    let _ = ok(
        svc,
        "/internal/progression/commit",
        &awards(match_id, ended_at, &[(id, bonus, 10)]),
    );
}

/// Internal routes need the service secret; without one configured they are off.
#[test]
fn internal_routes_refuse_without_the_secret() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, _) = account(&svc, "alpha");
    let body = awards("m1", T0, &[(&alpha, 10, 30)]);
    for path in [
        "/internal/progression/award-pending",
        "/internal/progression/commit",
        "/internal/progression/rollback",
        "/internal/progression/decay-index",
        "/internal/progression/seat-ticket",
    ] {
        assert_eq!(internal(&svc, path, None, &body).status, 401, "{path}");
        assert_eq!(
            internal(&svc, path, Some("wrong"), &body).status,
            401,
            "{path}"
        );
    }
    // Nothing was written.
    assert_eq!(
        block_on(svc.store().awards_for_match("m1")).unwrap(),
        Vec::new()
    );
    // The public prefix never reaches them.
    let resp = block_on(svc.handle(&make_req(
        "POST",
        "/api/account/internal/progression/commit",
        None,
        b"{}",
    )));
    assert_eq!(resp.status, 404);

    let unconfigured = make_service(&clock).unwrap();
    assert_eq!(
        internal(
            &unconfigured,
            "/internal/progression/commit",
            Some("x"),
            &body
        )
        .status,
        503
    );
}

/// Bad bodies and unknown accounts are refused before anything is written.
#[test]
fn internal_routes_validate_bodies() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, _) = account(&svc, "alpha");
    let secret = std::str::from_utf8(SECRET).unwrap();
    let post = |path: &str, body: &Value| internal(&svc, path, Some(secret), body).status;
    let pending = "/internal/progression/award-pending";
    assert_eq!(post(pending, &awards("m1", T0, &[("nobody", 5, 5)])), 404);
    assert_eq!(
        post(pending, &awards("bad id!", T0, &[(&alpha, 5, 5)])),
        400
    );
    assert_eq!(post(pending, &awards("m1", T0, &[])), 400);
    assert_eq!(post(pending, &awards("m1", T0, &[(&alpha, 5, -1)])), 400);
    assert_eq!(
        post(
            pending,
            &awards("m1", T0, &[(&alpha, 5, 5), (&alpha, 6, 6)])
        ),
        400
    );
    assert_eq!(post(pending, &json!({"matchId": "m1"})), 400);
    assert_eq!(
        block_on(svc.store().awards_for_match("m1")).unwrap(),
        Vec::new()
    );
}

/// A second `award-pending` for the same (match, account) changes nothing.
#[test]
fn pending_is_idempotent() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, cookie) = account(&svc, "alpha");
    let first = ok(
        &svc,
        "/internal/progression/award-pending",
        &awards("m1", T0, &[(&alpha, 14, 30)]),
    );
    let second = ok(
        &svc,
        "/internal/progression/award-pending",
        &awards("m1", T0, &[(&alpha, 99, 99)]),
    );
    assert_eq!(first, second);
    assert_eq!(second["awards"][0]["bonus"], 14);
    let rows = block_on(svc.store().awards_for_match("m1")).unwrap();
    assert_eq!(rows.len(), 1);

    let view = progression(&svc, &cookie);
    assert_eq!(view["pendingPoints"], 14);
    assert_eq!(view["pendingCredits"], 30);
    assert_eq!(view["points"], 0);
    assert_eq!(view["rank"], Value::Null);
    assert_eq!(view["total"], 0);
}

/// Only committed points earn experience, one XP per 10,000 points (website FAQ §6.3).
#[test]
fn committed_points_earn_experience() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, cookie) = account(&svc, "alpha");
    let values = awards("xp", T0, &[(&alpha, 20_300, 20_300)]);
    let _ = ok(&svc, "/internal/progression/award-pending", &values);
    assert_eq!(progression(&svc, &cookie)["xpPoints"], 0);
    let _ = ok(&svc, "/internal/progression/commit", &values);
    assert_eq!(progression(&svc, &cookie)["xpPoints"], 2);
}

/// Commit replaces the pending values and applies once.
#[test]
fn commit_applies_once() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, cookie) = account(&svc, "alpha");
    let _ = ok(
        &svc,
        "/internal/progression/award-pending",
        &awards("m1", T0, &[(&alpha, 14, 30)]),
    );

    let done = ok(
        &svc,
        "/internal/progression/commit",
        &awards("m1", T0, &[(&alpha, 10, 26)]),
    );
    assert_eq!(done["results"][0]["outcome"], "committed");
    let view = progression(&svc, &cookie);
    assert_eq!(
        (view["points"].as_i64(), view["credits"].as_i64()),
        (Some(10), Some(26))
    );
    assert_eq!(view["pendingPoints"], 0);
    assert_eq!(view["rank"], 1);
    assert_eq!(view["total"], 1);

    let again = ok(
        &svc,
        "/internal/progression/commit",
        &awards("m1", T0, &[(&alpha, 500, 500)]),
    );
    assert_eq!(again["results"][0]["outcome"], "already_committed");
    let view = progression(&svc, &cookie);
    assert_eq!(
        (view["points"].as_i64(), view["credits"].as_i64()),
        (Some(10), Some(26))
    );
    let rows = block_on(svc.store().awards_for_match("m1")).unwrap();
    assert_eq!((rows[0].bonus, rows[0].credits), (10, 26));
}

/// A commit without a prior pending row still applies; a pending row the validator left out is rolled back.
#[test]
fn commit_without_pending_and_leftovers() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, _) = account(&svc, "alpha");
    let (beta, _) = account(&svc, "beta");
    let _ = ok(
        &svc,
        "/internal/progression/award-pending",
        &awards("m1", T0, &[(&alpha, 14, 30), (&beta, -8, 10)]),
    );
    let _ = ok(
        &svc,
        "/internal/progression/commit",
        &awards("m1", T0, &[(&alpha, 14, 30)]),
    );
    let rows = block_on(svc.store().awards_for_match("m1")).unwrap();
    let states: Vec<_> = rows
        .iter()
        .map(|r| (r.account_id.clone(), r.state))
        .collect();
    assert!(states.contains(&(alpha.clone(), AwardState::Committed)));
    assert!(states.contains(&(beta, AwardState::RolledBack)));

    let _ = ok(
        &svc,
        "/internal/progression/commit",
        &awards("m2", T0 + 1, &[(&alpha, 3, 4)]),
    );
    let row = block_on(svc.store().progression(&alpha)).unwrap().unwrap();
    assert_eq!((row.points, row.credits, row.ranked_matches), (17, 34, 2));
}

/// Rollback drops pending awards and never touches committed totals.
#[test]
fn rollback_keeps_committed_totals() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, cookie) = account(&svc, "alpha");
    commit_one(&svc, "m1", T0, &alpha, 20);
    let _ = ok(
        &svc,
        "/internal/progression/award-pending",
        &awards("m2", T0 + 10, &[(&alpha, 14, 30)]),
    );
    assert_eq!(progression(&svc, &cookie)["pendingPoints"], 14);

    let undone = ok(
        &svc,
        "/internal/progression/rollback",
        &json!({"matchId": "m2"}),
    );
    assert_eq!(undone["rolledBack"], 1);
    let view = progression(&svc, &cookie);
    assert_eq!(
        (view["points"].as_i64(), view["pendingPoints"].as_i64()),
        (Some(20), Some(0))
    );

    // Rolling back a committed match changes nothing.
    let none = ok(
        &svc,
        "/internal/progression/rollback",
        &json!({"matchId": "m1"}),
    );
    assert_eq!(none["rolledBack"], 0);
    assert_eq!(progression(&svc, &cookie)["points"], 20);

    // A commit after a rollback is not applied.
    let late = ok(
        &svc,
        "/internal/progression/commit",
        &awards("m2", T0 + 10, &[(&alpha, 14, 30)]),
    );
    assert_eq!(late["results"][0]["outcome"], "rolled_back");
    assert_eq!(progression(&svc, &cookie)["points"], 20);
}

/// The level and the badge follow committed points; the level is never lowered.
#[test]
fn level_never_lowered() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, cookie) = account(&svc, "alpha");
    commit_one(&svc, "m1", T0, &alpha, 120);
    let view = progression(&svc, &cookie);
    assert_eq!(
        (view["level"].as_i64(), view["patent"].as_i64()),
        (Some(1), Some(2))
    );
    commit_one(&svc, "m2", T0 + 1, &alpha, 400);
    let view = progression(&svc, &cookie);
    assert_eq!(
        (view["level"].as_i64(), view["patent"].as_i64()),
        (Some(2), Some(4))
    );
    commit_one(&svc, "m3", T0 + 2, &alpha, -700);
    let view = progression(&svc, &cookie);
    assert_eq!(view["points"], -180);
    assert_eq!(
        (view["level"].as_i64(), view["patent"].as_i64()),
        (Some(2), Some(1))
    );
    commit_one(&svc, "m4", T0 + 3, &alpha, 2500);
    assert_eq!(progression(&svc, &cookie)["level"], 3);
}

/// The store itself never lowers the level: a commit computed from a stale read (a lower level than the one another
/// commit already stored) keeps the stored level (`MAX(highest_level, ?)`, T-528 mutation M6b).
#[test]
fn a_stale_lower_level_never_lowers_the_stored_level() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, _) = account(&svc, "alpha");
    commit_one(&svc, "m1", T0, &alpha, 600);
    let row = block_on(svc.store().progression(&alpha)).unwrap().unwrap();
    assert_eq!((row.points, row.highest_level), (600, 2));
    block_on(svc.store().commit_awards(
        "m2",
        &[crate::ledger::AwardValues {
            account_id: &alpha,
            bonus: -8,
            credits: 10,
        }],
        T0 + 1,
        "stale",
        T0 + 1,
    ))
    .unwrap();
    let row = block_on(svc.store().progression(&alpha)).unwrap().unwrap();
    assert_eq!((row.points, row.highest_level), (592, 2));
}

/// Transactions prepared from the same ledger snapshot can only apply one award per match.
#[test]
fn concurrent_awards_advance_totals_once_and_use_the_live_level() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (id, _) = account(&svc, "alpha");
    let entry = [crate::ledger::AwardValues {
        account_id: &id,
        bonus: 300,
        credits: 5,
    }];
    for key in ["first", "first", "second"] {
        block_on(svc.store().commit_awards(key, &entry, T0, "alpha", T0)).unwrap();
    }
    let row = block_on(svc.store().progression(&id)).unwrap().unwrap();
    assert_eq!(
        (
            row.points,
            row.credits,
            row.ranked_matches,
            row.highest_level
        ),
        (600, 10, 2, 2)
    );
}

/// Ranking orders committed points with the ADR ties, shares positions, pages and is live.
#[test]
fn ranking_order_and_shared_positions() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, _) = account(&svc, "alpha");
    clock.advance(10);
    let (beta, _) = account(&svc, "beta");
    clock.advance(10);
    let (gamma, _) = account(&svc, "gamma");
    clock.advance(10);
    let (delta, _) = account(&svc, "delta");
    let (_unranked, _) = account(&svc, "epsilon");

    // alpha and beta tie on 100; beta reached it earlier. gamma has 100 too but reached it last.
    commit_one(&svc, "a", T0 + 500, &alpha, 100);
    commit_one(&svc, "b", T0 + 400, &beta, 100);
    commit_one(&svc, "c", T0 + 600, &gamma, 100);
    commit_one(&svc, "d", T0 + 700, &delta, 40);

    let page = ranking(&svc, 0);
    assert_eq!(page["total"], 4);
    let names: Vec<_> = page["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["username"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["beta", "alpha", "gamma", "delta"]);
    let positions: Vec<_> = page["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["position"].as_i64().unwrap())
        .collect();
    assert_eq!(positions, [1, 1, 1, 4]);

    // A page starting inside the tie keeps the shared position.
    let page = ranking(&svc, 2);
    let positions: Vec<_> = page["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["position"].as_i64().unwrap())
        .collect();
    assert_eq!(positions, [1, 4]);
    assert_eq!(ranking(&svc, 4)["entries"].as_array().unwrap().len(), 0);

    // Live: a new commit moves delta to the top at once; pending points never count.
    let _ = ok(
        &svc,
        "/internal/progression/award-pending",
        &awards("e", T0 + 800, &[(&delta, 1000, 1)]),
    );
    assert_eq!(ranking(&svc, 0)["entries"][0]["username"], "beta");
    commit_one(&svc, "f", T0 + 900, &delta, 100);
    let page = ranking(&svc, 0);
    assert_eq!(page["entries"][0]["username"], "delta");
    assert_eq!(page["entries"][0]["points"], 140);
    assert_eq!(page["entries"][0]["position"], 1);
    assert_eq!(page["entries"][1]["position"], 2);

    let mut bad = make_req("GET", "/api/account/ranking", None, b"");
    bad.query = "offset=-1".to_owned();
    assert_eq!(block_on(svc.handle(&bad)).status, 400);
}

/// `?around=me` centres the page on the signed-in account and reports its place and next badge.
#[test]
fn ranking_around_me_pages_to_the_viewer() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let mut cookies = Vec::new();
    for index in 0..60_i64 {
        let (id, cookie) = account(&svc, &format!("p{index:03}"));
        clock.advance(1);
        commit_one(
            &svc,
            &format!("m{index}"),
            T0 + 1000 + index,
            &id,
            1000 - index,
        );
        cookies.push(cookie);
    }
    let around = |cookie: &str| {
        let mut req = make_req("GET", "/api/account/ranking", Some(cookie.to_owned()), b"");
        req.query = "around=me".to_owned();
        block_on(svc.handle(&req))
    };
    // p055 holds index 55: points 945, the page starts at 50 and the next badge is patent 6 at 1500.
    let resp = around(&cookies[55]);
    assert_eq!(resp.status, 200);
    let body: Value = serde_json::from_slice(&resp.body).unwrap();
    assert_eq!(body["offset"], 50);
    assert_eq!(body["total"], 60);
    assert_eq!(body["entries"].as_array().unwrap().len(), 10);
    assert_eq!(body["entries"][5]["username"], "p055");
    assert_eq!(body["viewer"]["index"], 55);
    assert_eq!(body["viewer"]["position"], 56);
    assert_eq!(body["viewer"]["points"], 945);
    assert_eq!(body["viewer"]["patent"], 4);
    assert_eq!(body["viewer"]["nextPatent"]["patent"], 5);
    assert_eq!(body["viewer"]["nextPatent"]["points"], 1000);
    // Index 59 sits on the same short page; an unranked account gets the first page without a viewer.
    let last: Value = serde_json::from_slice(&around(&cookies[59]).body).unwrap();
    assert_eq!(last["offset"], 50);
    assert_eq!(last["entries"].as_array().unwrap().len(), 10);
    let (_id, newcomer) = account(&svc, "zeta");
    let first: Value = serde_json::from_slice(&around(&newcomer).body).unwrap();
    assert_eq!(first["offset"], 0);
    assert!(first.get("viewer").is_none());
    // Signed out and a bad value are refused.
    let mut anonymous = make_req("GET", "/api/account/ranking", None, b"");
    anonymous.query = "around=me".to_owned();
    assert_eq!(block_on(svc.handle(&anonymous)).status, 401);
    anonymous.query = "around=you".to_owned();
    assert_eq!(block_on(svc.handle(&anonymous)).status, 400);
}

/// A seat ticket verifies with the secret, carries the committed standing and expires.
#[test]
fn seat_ticket_verifies_and_expires() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, cookie) = account(&svc, "alpha");
    commit_one(&svc, "m1", T0, &alpha, 600);

    let answer = ok(
        &svc,
        "/internal/progression/seat-ticket",
        &json!({"accountId": alpha}),
    );
    let ticket = answer["ticket"].as_str().unwrap();
    let claims = verify_seat_ticket(SECRET, ticket, T0 + 1).unwrap();
    assert_eq!(
        (
            claims.account.as_str(),
            claims.level,
            claims.patent,
            claims.rank
        ),
        (alpha.as_str(), 2, 4, Some(1))
    );
    assert_eq!(claims.exp, T0 + SEAT_TICKET_TTL_SECS);
    assert_eq!(answer["expiresAt"], T0 + SEAT_TICKET_TTL_SECS);

    assert_eq!(
        verify_seat_ticket(SECRET, ticket, T0 + SEAT_TICKET_TTL_SECS - 1).map(|_| ()),
        Ok(())
    );
    assert_eq!(
        verify_seat_ticket(SECRET, ticket, T0 + SEAT_TICKET_TTL_SECS),
        Err(TicketError::Expired)
    );
    assert_eq!(
        verify_seat_ticket(b"other", ticket, T0),
        Err(TicketError::BadSignature)
    );
    let (payload, mac) = ticket.split_once('.').unwrap();
    let forged = format!("{}.{mac}", payload.replace('A', "B"));
    assert!(verify_seat_ticket(SECRET, &forged, T0).is_err());
    assert_eq!(
        verify_seat_ticket(SECRET, "garbage", T0),
        Err(TicketError::Malformed)
    );

    // The player's own cookie resolves the account; an unranked account has a null rank.
    let by_cookie = ok(
        &svc,
        "/internal/progression/seat-ticket",
        &json!({"cookie": cookie}),
    );
    assert_eq!(by_cookie["accountId"], alpha.as_str());
    let (beta, _) = account(&svc, "beta");
    let unranked = ok(
        &svc,
        "/internal/progression/seat-ticket",
        &json!({"accountId": beta}),
    );
    assert_eq!(
        (
            unranked["level"].as_i64(),
            unranked["patent"].as_i64(),
            &unranked["rank"]
        ),
        (Some(1), Some(1), &Value::Null)
    );
    let missing = internal(
        &svc,
        "/internal/progression/seat-ticket",
        Some(std::str::from_utf8(SECRET).unwrap()),
        &json!({"accountId": "nobody"}),
    );
    assert_eq!(missing.status, 404);
}

/// The public seat-ticket route signs the signed-in caller's own standing and refuses the rest (`T-527`).
#[test]
fn public_seat_ticket_route_serves_the_session_account() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, cookie) = account(&svc, "alpha");
    commit_one(&svc, "m1", T0, &alpha, 600);

    let get = |cookie: Option<&str>| {
        block_on(svc.handle(&make_req(
            "GET",
            "/api/account/seat-ticket",
            cookie.map(str::to_owned),
            b"",
        )))
    };
    let resp = get(Some(&cookie));
    assert_eq!(resp.status, 200);
    let answer: Value = serde_json::from_slice(&resp.body).unwrap();
    let claims = verify_seat_ticket(SECRET, answer["ticket"].as_str().unwrap(), T0 + 1).unwrap();
    assert_eq!(
        (
            claims.account.as_str(),
            claims.level,
            claims.patent,
            claims.rank
        ),
        (alpha.as_str(), 2, 4, Some(1))
    );
    assert_eq!(get(None).status, 401);

    // A worker without the service secret cannot sign tickets.
    let bare = make_service(&clock).unwrap();
    let (_, bare_cookie) = account(&bare, "gamma");
    let resp = block_on(bare.handle(&make_req(
        "GET",
        "/api/account/seat-ticket",
        Some(bare_cookie),
        b"",
    )));
    assert_eq!(resp.status, 503);
}

/// The decay index counts earlier gains by the identical account set inside 24 hours.
#[test]
fn decay_index_counts_identical_sets_in_the_window() {
    let clock = FakeClock::new(T0);
    let svc = service(&clock);
    let (alpha, _) = account(&svc, "alpha");
    let (beta, _) = account(&svc, "beta");
    let (gamma, _) = account(&svc, "gamma");
    let day = 24 * 60 * 60;
    let decay = |match_id: &str, ended_at: i64, ids: &[&str]| {
        ok(
            &svc,
            "/internal/progression/decay-index",
            &json!({"matchId": match_id, "endedAt": ended_at, "accountIds": ids}),
        )
    };

    // Two gains by alpha against beta, one old gain, one loss, one gain against gamma.
    let _ = ok(
        &svc,
        "/internal/progression/commit",
        &awards("g1", T0, &[(&alpha, 14, 30), (&beta, -8, 10)]),
    );
    let _ = ok(
        &svc,
        "/internal/progression/award-pending",
        &awards("g2", T0 + 100, &[(&alpha, 14, 30), (&beta, -8, 10)]),
    );
    let _ = ok(
        &svc,
        "/internal/progression/commit",
        &awards("old", T0 - day - 1, &[(&alpha, 14, 30), (&beta, -8, 10)]),
    );
    let _ = ok(
        &svc,
        "/internal/progression/commit",
        &awards("loss", T0 + 200, &[(&alpha, -8, 10), (&beta, 14, 30)]),
    );
    let _ = ok(
        &svc,
        "/internal/progression/commit",
        &awards("other", T0 + 300, &[(&alpha, 14, 30), (&gamma, -8, 10)]),
    );

    let answer = decay("g3", T0 + 1000, &[&alpha, &beta]);
    assert_eq!(answer["decayIndex"][&alpha], 2);
    // beta's only gain is the "loss" match, where alpha lost.
    assert_eq!(answer["decayIndex"][&beta], 1);
    // The match being decided is never counted, and the window is 24 hours back from its end.
    assert_eq!(
        decay("g1", T0 + 1000, &[&alpha, &beta])["decayIndex"][&alpha],
        1
    );
    assert_eq!(
        decay("g3", T0 + day + 1, &[&alpha, &beta])["decayIndex"][&alpha],
        1
    );
    // A different account set shares nothing.
    assert_eq!(
        decay("g3", T0 + 1000, &[&alpha, &gamma])["decayIndex"][&alpha],
        1
    );
    assert_eq!(decay("g3", T0 + 1000, &[&alpha])["decayIndex"][&alpha], 0);
}
