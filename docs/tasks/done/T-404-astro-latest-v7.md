# T-404: Astro at the latest v7

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** `pnpm --filter @botzin/game build` and `pnpm --filter @botzin/game typecheck` both exit 0 on the new
  versions ([`../architecture/validation.md`](../architecture/validation.md))
- **Attempts:** 1/3
- **Depends on:** T-403

## Objective

`apps/game` runs on the newest Astro 7.x release, its integrations and the Vite they need, with any config or API
change the changelog requires applied.

## Done when

- [x] `astro`, `@astrojs/react` and the pinned `vite` are on the newest 7.x / matching releases (`pnpm view`, 2026-11-19)
- [x] `pnpm --filter @botzin/game build` exits 0
- [x] `pnpm --filter @botzin/game typecheck` exits 0

## Notes / evidence

Versions (`pnpm view <pkg> dist-tags.latest` and `versions`, 2026-11-19):

| Package          | Before | After   | Why                                                          |
| ---------------- | ------ | ------- | ------------------------------------------------------------ |
| `astro`          | ^7.4.4 | ^7.4.13 | `latest` tag; newest 7.x                                     |
| `@astrojs/react` | ^7.1.2 | ^7.1.9  | newest 7.x; React stays until T-406                          |
| `vite` (exact)   | 8.3.5  | 8.3.8   | `astro@7.4.13` depends on `vite ^8.3.8` (7.4.4 had `^8.3.5`) |

No `@astrojs/check`, `@astrojs/ts-plugin` or other Astro package is installed in `apps/game`.

**Why Vite is pinned.** `git log -S'"vite": "8.3.5"'` finds 06c2527 (T-366): `astro.config.mjs` imports `loadEnv`
from `vite` to read the build variables the way `import.meta.env` does, so `vite` became a direct dependency, pinned
exactly to the version Astro itself resolved ("vite 8.3.5, Astro 7.4.4 own, added for it") so the app and Astro share
one Vite. The pin keeps that meaning at 8.3.8, the version `astro@7.4.13`'s `^8.3.8` resolves to;
`pnpm --filter @botzin/game why vite` reports one version (8.3.8) used by astro, `@astrojs/vite-plugin-astro`,
`@vitejs/plugin-react` and the app. A later Astro bump moves this pin with it.

**Changelog read** (`gh api repos/withastro/astro/contents/packages/astro/CHANGELOG.md` and
`.../packages/integrations/react/CHANGELOG.md`, 7.4.5 to 7.4.13 and 7.1.3 to 7.1.9): patch releases only, no
breaking change, no config or API change required in `apps/game`. Items checked against the app:

- 7.4.8 "Updates CLI argument parsing": the e2e harnesses start `astro dev --host --port --config` and
  `build:debug` uses `--mode`/`--outDir`; `astro/dist/cli/flags.js` (7.4.13) still maps `config`, `mode`, `port` and
  `host`, and `astro build --help` lists `--mode` and `--outDir`. `astro.config.mjs` reads `process.argv` itself
  (`astroCommand`, `modeFromArguments`), not Astro's parser, so it is unaffected.
- 7.4.12 unpins `@astrojs/*` dependencies; `@astrojs/react` 7.1.5 widens its `oxc-transform-react` peer range. No
  action.
- 7.4.11 keeps Vite's `build.license` output; the app does not set it.
- i18n fixes in 7.4.6 and 7.4.13 matter to T-405, not here.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1 (2026-11-19, re-architect/Opus)

- **Did:** `pnpm --filter @botzin/game add astro@^7.4.13 @astrojs/react@^7.1.9`, then
  `add -D -E vite@8.3.8`; read both changelogs; checked the CLI flags the harnesses pass.
- **Result:** `pnpm --filter @botzin/game build` exit 0 ("1 page(s) built", "Complete!"); `typecheck` (`tsc --noEmit`)
  exit 0. No config or source change needed.
- **Files:** `apps/game/package.json`, `pnpm-lock.yaml`, this file.
- **Not run:** e2e, Classic, MVP (deferred by the owner to T-412/T-415). Dev-server start with the new CLI is
  covered there.
- **Status:** READY FOR VALIDATION.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS (`astro` 7.4.13 = npm `latest`, build and typecheck exit 0, attempt log above); the validator re-read the installed version; milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).
