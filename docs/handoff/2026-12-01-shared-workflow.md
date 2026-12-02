# Shared workflow, 2026-12-01

> **Status:** Built

The [agent loop](../architecture/agent-loop.md#improving-a-recurring-workflow) now uses task counts as a worked example.
The progress snapshot had missed nine open and fifteen completed task files. The [report](../architecture/doc-links.md#task-counts)
reads the working tree. At the next task move, use its output to refresh progress and check whether a manual recount was needed.
