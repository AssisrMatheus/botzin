# Owner review

Visual decisions (a re-bless, a mask, a look comparison with the original) and closing decisions go to the owner
through `tooling/review-board`. Waiting for the owner never blocks the loop: the task stays open as "awaiting owner"
and other work goes on.

## Build the page

1. Put every decision for this session into one manifest: `work/review-<date>-<topic>/manifest.json`. The schema is
   in [`tooling/index.md`](../../../../tooling/index.md#review-board). Unknown fields are errors, and every listed
   file must exist.
2. Per item: a `title`, a `body` that says what changed and why in two or three sentences, `look_for` (what the owner
   should check), `compares` with port and original side by side (plus the masked versions when a cell score used
   masks), and `choices` (for example `approve`, `reject`, or the options of a question).
3. View every PNG yourself before it goes on the page. A re-bless the owner approves on your word has to be right.
4. Check the width: the original was captured at 800x600, so the port frame must be too.

## Serve it

- On the LAN (the default): run in the background
  `pnpm --filter @botzin/review-board start serve "$PWD/work/review-<date>-<topic>/manifest.json" --host 0.0.0.0 --port 4321`
  and give the owner `http://192.168.18.32:4321/`. Never suggest an SSH tunnel for the review board. Port 4321 is
  also the Astro dev server's, so check that no dev server holds it.
- The owner off the LAN: follow the user memory `reference-remote-review-hosting` (a borrowed route behind basic
  auth on their server). Never send many rapid requests to that server: about 100 quick connections tripped its
  flood guard once.

## Read the answers

The tool prints `ANSWER` lines as the owner clicks, then `RESULT [...]` and `DONE` on submit, and writes
`review-result.json` beside the manifest. It exits by itself (0 on submit, 3 on timeout). Copy each answer into its
task's `## Questions` with the date, then act on it: re-bless, revert from the backup, or reopen the task.
