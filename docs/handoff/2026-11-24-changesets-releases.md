# Changesets releases

Contributors add a note naming the affected pnpm workspaces. GitHub Actions proposes dated package versions, changelog entries, paired Cargo versions, lockfiles and a dated game release marker in one PR. Merging that marker triggers deployment from its reviewed commit. The first notes describe Classic team play and release automation. [Contributor guide](../../CONTRIBUTING.md)

An isolated rehearsal bumped the selected packages, preserved untouched packages and kept the marker on an empty or repeated run. Static staging retained earlier immutable directories and reused identical assets. A one-byte change produced a new assets version. Release retries check commit identity and can resume a draft archive. A live release PR and Cloudflare deployment require the repository and environment configuration described in [the hosting guide](../architecture/cloudflare.md).

All workspace packages began the dated scheme at the existing staging release `2026-11-25-0.16.1`. Cargo and pnpm spell it `2026.11.25-0.16.1`. The release PR writer and preview share a dependency-aware plan.
