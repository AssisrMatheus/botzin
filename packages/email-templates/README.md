# `@botzin/email-templates`

Build-time MJML + EJS e-mail templates rendered into committed static files for the Rust account worker (`apps/accounts`). The Rust crate builds without Node, so every template change is regenerated and committed.

## Authoring

- Top-level templates live in `src/templates/*.mjml`; reusable layout fragments live in `src/templates/partials/` and are included with `<mj-include>`.
- Use `{%= data.value %}` for every EJS interpolation. This is EJS's XML-escaped output with XML-safe delimiters that survive MJML compilation. Raw output (`{%- ... %}`) is forbidden and rejected by `src/templates/no-raw-ejs.test.ts`.
- Keep structural styling static in MJML so MJML computes the layout at compile time. `src/theme.ts` is the single palette source (from `docs/research/ui-look.md` "Menus"); `src/render-mjml.ts` injects the generated `tokens.mjml` attributes partial before running MJML with `validationLevel: 'strict'`.
- HTML and plain text must be built from the same `TemplateCopy` object in `src/copy.ts` for every locale (`en` and `pt-BR`).
- Only the three runtime placeholders `{{username}}`, `{{link}}` and `{{minutes}}` may remain in the generated output; the Rust worker substitutes them at send time (HTML-escaped in HTML).

## Commands

```sh
pnpm --filter @botzin/email-templates generate   # render static files into apps/accounts/src/email/templates/generated/
pnpm --filter @botzin/email-templates test       # validate MJML, placeholders, determinism, and match against committed files
pnpm --filter @botzin/email-templates lint       # ESLint check
pnpm --filter @botzin/email-templates typecheck  # TypeScript check
```
