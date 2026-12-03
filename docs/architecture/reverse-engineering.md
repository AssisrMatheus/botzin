# Reverse engineering

> **Status:** Built

How we analyse the original game. The aim is a functional port (ADR 0001): we recover behaviour and reimplement it
on top of the open-source engine. We don't aim for a byte-matching decompilation.

- Use the install under `vendor/Botzin!!!/` as the shared source. Reuse the analysis files under `work/` and copy only the individual files a task needs to analyse or change. Keep task-specific captures and patches in the task directory.
- **Debugging source:** writing its memory and code at run time, or patching working copies under `work/`, is
  allowed for identifying, troubleshooting and reproducible captures; pick the best method. List every change in an
  evidence run's provenance (`architecture/reverse-engineering.md`).
- **Evidence order (owner):** decompiled code and data first; memory reads from the running original to validate;
  screenshot comparison only when nothing else can answer (for example, whether a texture looks right).
- **Visual parity is 95%, not pixel-perfect (owner, 2026-11-07).** A look comparison with the original passes at 95%
  agreement (`docs/architecture/validation.md`); what is drawn and every simulation value stay exact.
- **Rewrite freely, keep the logic (owner, 2026-11-07).** Ported code may be restructured for performance,
  parallelism, modularity and reusability. What may not change is the original's logic and its results: the same rule,
  the same values, the same order of effects, and determinism (equal inputs give equal outputs on every platform). A
  rewrite keeps its source citations and passes the parity tests of the code it replaces.
- **Validate from the code, not by playing (owner, 2026-11-07).** We reverse-engineer the game: a rule is checked by
  porting it from the original's decompiled code and data and testing the port against the values that code gives
  (unit and parity tests, headless sim runs that cite their source). Reverse-engineer more of the code when a check needs it, and only as much as a faithful port needs: the goal is a port that behaves like the original, not a 100% match of its binary (ADR 0001). Playing a match, the original's or the port's, is a second resort: only when code and data cannot answer,
  or as an occasional end-to-end check at a milestone, never as a task's routine oracle.
- **Implementation comes only from the original's code and data** (scripts, binary, assets), cited. Owner descriptions
  (`docs/research/gameplay-owner.md`) and screenshots say where to look and what to validate; they are never the
  source of a rule, value or behaviour. Once a rule is ported and its parity oracle passes, the ported code and its
  parity tests are the source of truth for later work (still traceable to the original's evidence), never the
  description.
- Every claim about the original game cites evidence (address, offset, string, script path, observation).
  Unverified claims are labelled `HYPOTHESIS`.
- Check whether code is stock Torque before analysing it: compare with `vendor/Torque-Marble-Blast-Gold/engine/`
  (layout and API closest to Botzin) and `vendor/tge14/$HWNDPARENT/engine/` (stock 1.4). Copy no code from either.
- One task per function or format. After 3 failed attempts, move the task to `docs/tasks/blocked/` and escalate.
- Original and dumped binaries run directly on a Windows host and only inside Wine on Linux or macOS
  ([analysis safety rules](reverse-engineering.md#safety)). On Linux prefer Proton through Lutris (`umu-run`, GE-Proton/UMU-Proton) over plain Wine.
  Analyse copies under `work/`.
- Every task names its **oracle** (a PASS/FAIL check); done means it passes, not that a reviewer agreed. A worker
  never edits the oracle it is being checked by. Full page: [`docs/architecture/validation.md`](docs/architecture/validation.md).
- Agents talk through files: each attempt appends to the task's `Attempt log`, and the next worker reads it first.
  Full page: [`docs/architecture/agent-loop.md`](docs/architecture/agent-loop.md).
- End every session with a note in `docs/handoff/`.

## Evidence

- **Every claim about the original game cites evidence:** a virtual address (`0x00401234` in `botzin.gll`), a file
  offset, a string, a script path, an OpenMASE source line, or a reproducible in-game observation.
- **Unverified claims are labelled `HYPOTHESIS`.** A hypothesis never reaches code without a task to verify it.
- **Engine first.** Before analysing a function or script, check whether it is stock Torque. If it is, link to the
  engine source and move on. Our effort goes into Botzin-specific code.

## Process

- **One task, one function or one format.** Keep a subagent's scope narrow.
- **Every task has an oracle**, and done means it passes. A reviewer's approval or a worker's explanation is not
  an oracle ([`validation.md`](validation.md)).
- **Work runs in the agent loop:** pick, brief, attempt, record, verify. Each attempt is logged in the task file,
  which carries all state between agents ([`agent-loop.md`](agent-loop.md)).
- **Retry cap.** After 3 failed attempts on the same task, move it to `tasks/blocked/` with notes on what was tried,
  and escalate to the `re-architect` agent.
- **When a task is done:** move its file to `tasks/done/`, update `progress.md`, add new terms to `glossary.md`, and
  record any hard-to-reverse decision as an ADR.
- **End every session** with `handoff/YYYY-MM-DD-<topic>.md`: what was done, what's next, what's uncertain.

## Safety

- Original and dumped binaries run directly on Windows and only inside the Wine prefix elsewhere. On Linux, prefer Proton through Lutris (`umu-run` with GE-Proton or UMU-Proton; installed:
  `/usr/bin/lutris`, `/usr/bin/umu-run`, GE-Proton 10/11 under `~/.steam/steam/compatibilitytools.d`) over plain Wine.
- Copy files out of `vendor/` into their own new directory under `work/` before analysing them.
- Scripts we write live in `tooling/`. Pass `work/` paths to them as arguments, and run Python that reads dumps with
  `python3 -I`, so nothing in a dump directory can be imported or executed.

## Agents and models

| Work                                                                               | Agent (`.claude/agents/`) | Model  |
| ---------------------------------------------------------------------------------- | ------------------------- | ------ |
| Searching files, strings and xrefs; summarising Ghidra output; inventorying assets | `re-explorer`             | Haiku  |
| Analysing one function, script or file format; writing loaders and ports           | `re-analyst`              | Sonnet |
| Architecture, engine/game boundaries, ADRs, tasks blocked after 3 attempts         | `re-architect`            | Opus   |

With a strong oracle, the cheaper agent does the bulk of the work; Opus is for designing oracles and for what is
left after the retry cap ([`validation.md`](validation.md#models)).

## Sources for implementation

Owner rule (2026-10-30): ported rules, values and behaviour come only from the original game's scripts, data and
engine code, cited as `script:` or `bin:` evidence. Descriptions of how the game plays (`research/gameplay-owner.md`)
and recorded observations guide the search and serve as validation; they are never the source of an implementation.
Once a rule is ported and its parity oracle passes, the ported code and its parity tests (with their links to the
original's evidence) are the source of truth for every later task; owner descriptions never override them.

Evidence order (owner, 2026-10-30): decompiled code and data first; memory reads from the running original (golden
traces) to validate; screenshot comparison last, only for questions code and memory cannot answer (visual parity).
Keep game launches few and batched.

## Capturing from the running original

Owner (2026-10-30): writing the running game's memory and code, and patching working copies under `work/`, is
allowed and valid for identifying, troubleshooting, debugging and making captures reproducible. Agents choose the
best method for the problem. Originals under `vendor/` stay untouched ([analysis safety rules](reverse-engineering.md#safety)). When a run is used as
evidence, its provenance lists every memory write and code patch (address, bytes or value, tick, reason), so readers
know what the original would have done unaided.

## Rewriting ported code

Owner rule, 2026-11-07: the port is not a transliteration. Ported code may be rewritten for performance, parallelism,
modularity and reusability (data-oriented layouts, batching, GPU work, shared modules), as long as the original's
logic stays intact and deterministic: the same rules, values and order of effects, and equal outputs for equal inputs
on every platform. A rewrite keeps the citations of the code it replaces and passes the same parity tests; a change in
any result is a bug, not an improvement.

## Binary analysis with REA

REA (`rea-agents`) is the static-analysis front end for Ghidra and Hopper. Setup and the human-facing guide:
[`README.md`](README.md#reverse-engineering-with-rea).

- Use the `rea` MCP tools when registered (`binary_session` to check the server, `open_binary` to start), and load
  the `reverse-engineer-anything` skill first. Otherwise call the CLI: `npx rea-agents <command> --help`.
- Analyse copies under `work/`, never paths under `vendor/` ([analysis safety rules](reverse-engineering.md#safety)).
- **Static and dynamic analysis are both allowed** while working on the port. Static: `inspect-artifact`, `analyze`,
  `decompile`, `function`, `address-to-file-offset` and other read-only inspection. Dynamic (`capture-process`,
  `debug-with-*`, `capture-*-scenario`, Frida, gdb): on Linux or macOS the original or dumped binary must run inside
  the Wine prefix (launched with `wine`, or attached to its Wine process); on Windows it runs directly
  ([analysis safety rules](reverse-engineering.md#safety)). The finished app never depends on Wine.
- Prefer `--provider ghidra`. Use Hopper as a second opinion; it is the demo build.
- REA's addresses, offsets and decompiled output are the evidence to cite. Pseudocode that REA marks as uncertain,
  or a name you inferred, is a `HYPOTHESIS` until a task verifies it.
- If `rea doctor` fails, stop and tell the user; do not install or reconfigure analysis engines yourself.

### To reverse-engineer the original game

The original install and analysis tools stay under the git-ignored `vendor/` and `work/` directories.

| Tool / material                 | Notes                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The original game               | A Wine prefix at `vendor/Botzin!!!/` with Botzin 1.17 installed. Ask the project owner; it is not downloadable from here                                                                                                                                                                                                                                                   |
| Botzin.OpenMASE                 | `git clone https://github.com/iagoMAO/Botzin.OpenMASE vendor/Botzin.OpenMASE` (GPL-3.0, see [`docs/architecture/vendor.md`](docs/architecture/vendor.md))                                                                                                                                                                                                                  |
| Torque engine source (TGE)      | `git clone https://github.com/HumanGamer/Torque-Marble-Blast-Gold vendor/Torque-Marble-Blast-Gold` and `git clone https://github.com/Elletra/tge14 vendor/tge14`. Botzin is TGE 1.3; no stock 1.3 tree is public, so these are the closest (1.2 base, and stock 1.4). No licence: reference only, see [`docs/research/engine-version.md`](docs/research/engine-version.md) |
| Wine (or Lutris / umu-run)      | Runs the original game. Original and dumped binaries never run natively                                                                                                                                                                                                                                                                                                    |
| Ghidra 12.1.x + JDK 21 or newer | Static analysis. On Arch/CachyOS: `sudo pacman -S ghidra`, installs to `/opt/ghidra`                                                                                                                                                                                                                                                                                       |
| Hopper (optional)               | Second static-analysis engine; the free demo is enough. See the note below for CachyOS                                                                                                                                                                                                                                                                                     |
| REA                             | Bridges Ghidra/Hopper to the CLI and to coding agents. See [Reverse engineering with REA](#reverse-engineering-with-rea)                                                                                                                                                                                                                                                   |
| x64dbg under Wine, Blender      | Unpacking and runtime inspection; checking converted assets                                                                                                                                                                                                                                                                                                                |

## Reverse engineering with REA

[REA](https://github.com/morluto/rea) (`rea-agents` on npm) runs Ghidra and Hopper headlessly, from the terminal and
as an MCP server, so agents can decompile and cite evidence from the original binaries.

### Set up

1. Install the requirements above. REA needs Node 24.22.1+ (or 22.23.4+, or 26.12.1+), and on Linux a
   procps-compatible `ps` (the `procps-ng` package).
2. Point REA at the engines. In fish:

   ```fish
   set -Ux GHIDRA_INSTALL_DIR /opt/ghidra
   set -Ux HOPPER_LAUNCHER_PATH /opt/hopper/bin/Hopper   # only if Hopper is installed
   ```

   In bash/zsh, `export` the same variables from your shell profile.

3. Run setup, choose the agents to register (Claude Code, Codex, …) and approve the plan:

   ```sh
   npx rea-agents@latest setup
   ```

   It registers an MCP server named `rea` and installs the `reverse-engineer-anything` skill. Restart the agents
   afterwards.

4. Check it:

   ```sh
   npx rea-agents doctor            # whole environment
   npx rea-agents doctor --provider ghidra
   ```

   Hopper and Ghidra must report `ok: true`. IDA, JADX and Kuna are optional and stay `ok: false`; this project
   does not need them.

**Hopper on CachyOS.** REA's own Hopper install fails there: Hopper's package depends on `zlib>=1.3`, and CachyOS's
`zlib-ng-compat` provides an unversioned `zlib`. Download the Arch package from hopperapp.com and install it with
`sudo pacman -U --assume-installed zlib=1.3.1 Hopper-<version>-Linux-demo.pkg.tar.xz`. Never remove
`zlib-ng-compat` to make room for `zlib`; most of the system depends on it. Upgrading Hopper later needs the same
flag.

### Use

Always analyse a **copy** under `work/`, never the file in `vendor/`:

```sh
mkdir -p work/bin && cp "vendor/Botzin!!!/drive_c/Program Files (x86)/Green Land Studios/BOTZIN/botzin.gll" work/bin/

npx rea-agents inspect-artifact work/bin/botzin.gll          # what is this file, what to probe next
npx rea-agents analyze work/bin/botzin.gll --provider ghidra  # overview: sections, imports, functions
npx rea-agents decompile work/bin/botzin.gll 0x00401234       # pseudocode for one function
npx rea-agents function work/bin/botzin.gll 0x00401234        # one function with full evidence
npx rea-agents --help                                         # every command
```

`botzin.gll` ships packed ([`docs/research/binary-survey.md`](docs/research/binary-survey.md)), so decompiling the
copy as shipped mostly shows the unpacker. Point `analyze`, `decompile` and `function` at the unpacked dump once
task T-001 produces one.

Add `--snapshot work/rea/<name>` to reuse analysis between runs, and `--format json` to script against the output.
`address-to-file-offset` turns an address into the file offset to cite as evidence.

From an agent, ask in plain language ("decompile the function that parses `lang.bin` in `work/bin/botzin.gll` and
cite the addresses"); the `rea` MCP server and the skill do the rest.

**Static and dynamic.** REA can also launch processes, debug and capture (`capture-process`, `debug-with-gdb`, …).
On Linux or macOS the original and dumped binaries must run inside the Wine prefix for that (launched with `wine`
or attached to the Wine process); on Windows they run directly.
Wine is only a development aid; the finished app never needs it.
