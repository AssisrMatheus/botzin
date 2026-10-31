# Mail

> **Status:** Built

Agents talk through files, never through the orchestrator's chat.

| File              | Carries                                                                                 | Written by |
| ----------------- | --------------------------------------------------------------------------------------- | ---------- |
| `T-NNN.md`        | One task's append-only inbox. Its worker reads it before starting                       | Any agent  |
| `orchestrator.md` | Requests to the orchestrator: new tasks, reviews, blocked work, questions for the owner | Any agent  |

Each message is appended as a level-2 heading (`##`, so markdown lint passes):

```md
## YYYY-MM-DD <from> -> T-NNN: <subject>

Short body, with links to files, not pasted contents.
```

The orchestrator deletes messages in `orchestrator.md` once handled. Task inboxes are never edited, only appended.
Lasting conclusions go into `research/`, `adr/` or a spec, not into mail.
