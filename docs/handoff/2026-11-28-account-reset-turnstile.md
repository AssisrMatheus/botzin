# Password reset, Turnstile and the live account service

T-512 puts the optional accounts online. Children: T-513 (worker: e-mail, reset, Turnstile, adapters), T-514 (MJML +
EJS templates), T-515 (login screen modes, Turnstile widget, deployment). Contract:
[accounts](../specs/networking/accounts.md); earlier work: [optional accounts](2026-11-28-optional-accounts.md).

## Live on Cloudflare (account 839247e5…)

- **D1 `botzin-accounts`** (`3282635e-…`, ENAM): migrations 0001 and 0002 applied. CI migrates and deploys the
  account worker on every push to `main`; a failure there never blocks the site.
- **Worker `botzin-accounts`**: reachable only through the directory worker's `ACCOUNTS` binding at
  `https://botzin.assisr.com/api/account/*` (`workers_dev` is off). Secrets: `ACCOUNT_PEPPER` (random, held only by
  Cloudflare; losing the worker would force every player to reset) and `TURNSTILE_SECRET_KEY`. Bindings: D1, the
  `LOGIN_LIMITER` rate limit (20 per minute per IP) and `send_email` (sender `noreply@botzin.assisr.com`).
- **Turnstile** widget `botzin-accounts`: managed mode, `botzin.assisr.com`, site key `0x4AAAAAAGXgNguWxgcMc5hr`
  (public, in the release workflow). A copy of its secret is in `~/.config/botzin/turnstile.json` on the owner's
  machine.
- **E-mail Sending**: `botzin.assisr.com` is onboarded (SPF, DKIM and DMARC on `cf-bounce.` and `_dmarc.`).
  `adowtatepmar@gmail.com` is a verified destination.

## What players see

- The login screen labels use the art's black Ozone face, and the word OFFLINE is never drawn. The big display
  carries the message of the day, with short guidance copy instead in the forgot and reset modes.
- Registration takes an optional e-mail. FORGOT PASSWORD? sends a 30-minute, single-use link, and `#reset=<token>`
  opens the screen in reset mode.
- Turnstile stays invisible unless Cloudflare wants an interaction.
- The reset e-mail looks like the login screen: the mascot, the steel panel, the wordmark, the azure display and the
  silver button, with the pictures cropped from the original art by `apps/accounts/build.rs`. The owner checked it
  in Gmail iOS dark mode.

## Testing notes

- Turnstile refuses automated browsers (`navigator.webdriver`). To drive the production path headlessly, run
  `wrangler dev --remote --var TURNSTILE_SECRET_KEY:` from `apps/accounts`: it uses the real D1 and `send_email`,
  with Turnstile off for that local session only. Send `Sec-Fetch-Site: same-origin` on POSTs.
- Locally, `pnpm --filter @botzin/accounts dev` uses the `log` e-mail adapter (the reset link is written to the
  worker log).

## Open

- **Real players get no reset e-mail yet.** On Workers Free, Email Sending reaches only verified addresses. Choosing
  Resend (free tier) or Workers Paid is one new adapter module plus `EMAIL_ADAPTER` (owner decision).
- No e-mail on an account means no recovery (T-509).
- Validator notes (PASS): `forgot` answers after the send, so its timing can reveal an account with an e-mail;
  sending through `ctx.waitUntil` would close that. Turnstile does not check the hostname.
- The global chat history was cleared once at the owner's request (`cleared/global-chat/2026-11-28`).
