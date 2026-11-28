# T-514: Password-reset e-mail templates (MJML + EJS)

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/email-templates test` passes: MJML strict validation, both locales rendered,
  only the three placeholders left, and the committed files under `apps/accounts/src/email/templates/generated/`
  equal a fresh render
- **Attempts:** 1/3
- **Depends on:** none (parent T-512)

## Objective

A TypeScript build-time package `packages/email-templates` that renders the password-reset e-mail from MJML + EJS in
English and Brazilian Portuguese, in the Botzin menu look, for the Rust worker.

## Done when

- [x] `generate` renders `password-reset.<en|pt-BR>.{html,txt,subject}` into `apps/accounts/src/email/templates/generated/`
- [x] Copy in both languages; HTML and text from one copy object; only `{{username}}`, `{{link}}`, `{{minutes}}` left
- [x] Tests as in the oracle; `README.md` for authors

## Notes / evidence

Reference: `../odinlite-game/packages/email-templates` (`compile.mjs`, `src/templates`, `theme.ts`). Colours:
`docs/research/ui-look.md` "Menus".

## Questions

## Attempt log

### Attempt 1 (2026-11-28, Antigravity/Gemini 4 Neon re-analyst)

- Created `@botzin/email-templates` (`packages/email-templates/`) with MJML strict compilation (`mjml` 5.4.1) and EJS (`ejs` 7.0.2, XML-safe `{%= ... %}` delimiters), Botzin menu palette (`src/theme.ts`), single-source English and Brazilian Portuguese copy (`src/copy.ts`), plain-text renderer (`src/text.ts`), deterministic `generate` script (`compile.mjs`), and `README.md`.
- Generated committed static templates under `apps/accounts/src/email/templates/generated/password-reset.{en,pt-BR}.{html,txt,subject}` leaving only `{{username}}`, `{{link}}`, and `{{minutes}}`.
- Oracle & checks:
  - `pnpm --filter @botzin/email-templates generate` -> exit 0
  - `pnpm --filter @botzin/email-templates test` -> 4 pass, 0 fail (40 expect() calls: strict MJML validation, both locales, placeholder allow-list, no raw EJS, determinism, byte-for-byte match against committed files)
  - `pnpm --filter @botzin/email-templates typecheck` -> exit 0
  - `pnpm --filter @botzin/email-templates lint` -> `✓ No problems in 14 files`
  - `pnpm exec bun fmt --check --ignore-unknown packages/email-templates apps/accounts/src/email/templates/generated` -> clean
  - `pnpm --silent --filter @botzin/doc-links start check` -> `PASS doc-links check: 8159 citations in 1930 files, 556 Covers entries, 0 broken`

### Validation (2026-11-28, re-architect validator, Claude Opus 5.5)

PASS. Oracles rerun by the validator: `@botzin/accounts` 17 and lint, `@botzin/account` 2, `@botzin/email-templates`
4, `LoginScreen.test.tsx` 10, `apps/game` `src/account` 7 and `login-screen.dom.test.tsx` 2; production health 200
and `email/x/logo.png` a 160x46 PNG; no PNG derived from the originals tracked. Report:
`work/accounts/validation-t512.md` (main tree). Left as notes: `forgot` answers after the database write and the send
(a timing difference reveals an account with an e-mail); two concurrent resets with one token race (only the token
holder can, last write wins); Turnstile does not check the hostname.
