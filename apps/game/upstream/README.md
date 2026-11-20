# `@astrojs/solid-js` 8 before its npm release

These two tarballs are Astro's Solid integration and its Solid 2 renderer, built from
[withastro/astro](https://github.com/withastro/astro) at commit `c302892e4a2434fb4d8e66702576f5406e63d986`
(`main`, 2026-11-20) before either is on npm. The owner allowed this on 2026-11-20 (T-418), and the decision is
[ADR 0041](../../../docs/adr/0041-astro-solid-integration-8-from-git.md).

| File                                              | Package                                                             | Upstream folder               |
| ------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------- |
| `astrojs-solid-js-8.0.0-git.c302892.tgz`          | `@astrojs/solid-js` (`apps/game/package.json`, `file:`)             | `packages/integrations/solid` |
| `astrojs-solid-js-renderer-0.2.0-git.c302892.tgz` | `@astrojs/solid-js-renderer` (`overrides` in `pnpm-workspace.yaml`) | `packages/renderers/solid-js` |

Each tarball holds `dist/` (JavaScript and type declarations), `package.json`, `README.md` and `LICENSE`.
`pnpm-lock.yaml` records each file's sha512, so an install with a changed file fails.

- **Rebuild:** follow ADR 0041 Decision 2 (git commands, toolchain and pack order). The result is byte-identical to
  these files (checked by the T-418 validator, `work/t-418/validator.md`).
- **Exit:** when `@astrojs/solid-js` 8 is on npm, depend on it by version, delete this folder and the `overrides`
  entry (ADR 0041 Decision 7).

## Licence

Both packages are MIT. The full `LICENSE` file is inside each tarball (`package/LICENSE`); it also carries the MIT
notices of the parts of Astro that come from SvelteKit and Vite. Astro's own notice:

```text
MIT License

Copyright (c) 2021 Fred K. Schott

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
