# Rebuilds the code knowledge graph in graphify-out/ in the background after a commit, merge or branch checkout
# (docs/architecture/tooling.md "Agent token tools"): AST only, no LLM, nothing leaves the machine. Then adds the
# checked links between code, tests and docs as EXTRACTED edges (doc-links graph, docs/architecture/doc-links.md). Silent, and skipped
# when graphify is not installed, the graph was never built, or another rebuild holds the lock.
command -v graphify >/dev/null 2>&1 || exit 0
[ -f graphify-out/graph.json ] || exit 0
lock=graphify-out/.update.lock
# A lock older than ten minutes was left by a killed rebuild.
find "$lock" -maxdepth 0 -mmin +10 -exec rmdir {} \; 2>/dev/null
mkdir "$lock" 2>/dev/null || exit 0
(GRAPHIFY_BACKEND=none graphify update . >/dev/null 2>&1; pnpm --silent --filter @botzin/doc-links start graph >/dev/null 2>&1; rmdir "$lock") </dev/null >/dev/null 2>&1 &
exit 0
