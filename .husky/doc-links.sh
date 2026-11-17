# Runs the doc-links tool (docs/architecture/doc-links.md) for the git hooks. The built binary runs directly when it is
# newer than its sources: about 0.1 s, and no wait on Cargo's build-directory lock while another job compiles.
# Otherwise cargo rebuilds it first. Arguments pass through.
bin=target/debug/doc-links
[ -f "$bin.exe" ] && bin="$bin.exe"
if [ -f "$bin" ] && [ -z "$(find tooling/doc-links/src tooling/doc-links/Cargo.toml Cargo.toml Cargo.lock -newer "$bin" 2>/dev/null | head -n 1)" ]; then
  exec "$bin" "$@"
fi
exec pnpm --silent --filter @botzin/doc-links start "$@"
