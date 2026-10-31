# Tasks

> **Status:** Built

One file per unit of work, named `T-NNN-<title>.md`, in the folder that matches its state:

| Folder     | State                                                |
| ---------- | ---------------------------------------------------- |
| `open/`    | Ready to pick up, or in progress                     |
| `blocked/` | Stuck after 3 attempts, with notes on what was tried |
| `done/`    | Finished; durable findings copied to `research/`     |

Create new tasks from [`template.md`](template.md). Move the file when its state changes, and update
[`../progress.md`](../progress.md).

Each task names its oracle, the check that decides PASS or FAIL ([`../architecture/validation.md`](../architecture/validation.md)).
The task file is also where agents talk to each other: every attempt appends to its `Attempt log`
([`../architecture/agent-loop.md`](../architecture/agent-loop.md)).
