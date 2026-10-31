# T-002: Identify the exact Torque version

- **Goal:** G2
- **Agent:** re-analyst (discriminator list), re-explorer (probe run)
- **Oracle:** a probe over a frozen discriminator list `work/t-002/discriminators.csv` runs on `work/bin/botzin.patch.exe`. Each row gives a feature, the release that introduced or removed it, an external citation, and a binary probe (string, console function or class name, assert path, or address). The probe prints `PASS` when every row agrees with exactly one release, 1.2 or 1.3, and at least 3 rows are 1.2 → 1.3 changes with a GarageGames changelist or release-note citation. Otherwise it prints `FAIL` and lists the rows that disagree. The list and probe are frozen and reviewed by `re-architect` before the first run.
- **Attempts:** 1/3
- **Depends on:** T-001

## Objective

Answer open question Q1: pin Botzin's engine release to TGE 1.2 or 1.3. (Q2, the engine-base ADR, has moved to its
own task; see Notes.)

## Done when

- [ ] Discriminator list and probe written, then reviewed by `re-architect` (mail it to `docs/mail/orchestrator.md`)
- [ ] Probe prints `PASS`; `research/engine-version.md` and Q1 in `research/open-questions.md` updated with its rows

## Notes / evidence

Attempt 1 ruled out TGE 1.4/1.5: the engine is TGE 1.3 (`HYPOTHESIS` against 1.2) with the Synapse Lighting Pack. Evidence and the two reference trees (`vendor/Torque-Marble-Blast-Gold`, `vendor/tge14`) are in `research/engine-version.md`. Work from `work/bin/botzin.patch.exe`, an unpacked `botzin.gll`.

### Oracle review, 2026-10-30, re-architect

**Decision.** The old oracle is replaced: it needed a buildable TGE 1.3 tree and MSVC 2005, which we don't have. It
also asked for more than the question needs. Console function names and assert paths can be compared without
building anything, as attempt 1 did. The open point is attribution: which differences belong to 1.3 rather than
1.2. The new oracle makes that attribution explicit, cited and checkable.

**Scope change (split).**

- T-002 keeps Q1 only.
- Q2, the engine-base ADR, becomes a new task (proposed to the orchestrator). Its inputs are T-002's result and
  T-008's WASM spike, and it is owned by `re-architect`. The choice of base depends on what builds to WASM and on
  ADR 0001 (functional port), more than on 1.2 versus 1.3.
- "Matching source tree located; licence recorded" is not a done criterion any more: no agent can make that happen.
  It stays as the owner question below.
- T-003 no longer depends on T-002: its round trip now uses Botzin's own compiler in Wine (T-003 Notes). T-002
  is off the MVP critical path.

**Where the citations can come from.**

- `engine/engine.changelog.txt` in both reference trees covers only 1.2 and links to
  `http://www.garagegames.com/docs/torque.sdk/changelist/`. Try archived copies of that page and of the TGE 1.3
  release notes (Wayback Machine).
- Use a `diff` of `vendor/Torque-Marble-Blast-Gold` against `vendor/tge14` to find candidate features. The diff
  alone does not show which of 1.3 or 1.4 a change came in, so every row needs an external date or release
  citation.
- Attempt 1's `GuiBitmapButtonTextCtrl` row is valid only with a citation that 1.3 introduced it. Without one,
  the MBG reconstruction may simply have dropped it.

**Rejected.** Building stock 1.4 and subtracting it (it can't tell 1.2 from 1.3). Function ID or BSim against a
rebuilt engine (that is T-006's method, it needs the same missing toolchain, and it answers a different question).
Accepting "1.2/1.3-era" without a test (that is the current `HYPOTHESIS`, and it is not a result).

If no 1.3 change list can be found, the probe can't reach 3 cited rows. After attempt 3, move the task to
`blocked/` with the owner question. Don't lower the threshold.

## Questions

- No stock TGE 1.3 source is public that we found. Does the project owner, or Green Land Studios, have a licensed TGE 1.3 SDK, or know where one is?
- 2026-10-30: Does anyone have the GarageGames TGE 1.3 release notes or changelist (forum posts, SDK `ReadMe`)?
  Three cited 1.2 → 1.3 changes are enough for the oracle.

## Attempt log

### Attempt 1: 2026-10-30, orchestrator (Claude Opus)

- **Tried:** strings, `objdump -d` and RTTI names from `botzin.patch.exe`, compared with the console function
  names, console classes and file paths of `vendor/tge14` (stock 1.4) and `vendor/Torque-Marble-Blast-Gold`
  (1.2 base).
- **Oracle:** not run; it needs a buildable 1.3 tree and MSVC 2005.
- **Output:** 146 assert paths, flat `engine/gui/`; 138 of them exist in the 1.2 tree; no TGE 1.4-only console
  function present; `.gft` font cache, not `.uft`. Lists in `work/engine-version/`.
- **Learned:** older than 1.4. `getVersionNumber` returns Botzin's 117, so the engine release is not stamped.
- **Next:** find a stock TGE 1.3 tree (see Questions), or list the 1.2 → 1.3 changes and check each in the binary.

### Review: 2026-10-30, re-architect (oracle review, not an attempt)

- **Changed:** Oracle line, Agent, Objective and Done when. The oracle is now a probe over a cited, frozen
  discriminator list instead of a build of a 1.3 tree. Q2 (engine-base ADR) is split out into a new task. Reasoning
  in Notes, "Oracle review".
- **Unchanged:** Attempts stay 1/3, and attempt 1's evidence stands.
- **Next:** attempt 2 searches for archived 1.3 change lists, writes `work/t-002/discriminators.csv` and the probe,
  and mails them for review before running the probe.

## Triage (2026-10-30, re-architect)

**Decision: defer.** Not needed for the MVP.

- **Why.** ADR 0011 Decision 1 runs no Torque C++ and no TorqueScript in the MVP tick; every engine mechanic is
  rebuilt in Rust from the decompiled function and proven against golden traces. Each port task already compares
  its function with both reference trees (`vendor/Torque-Marble-Blast-Gold`, `vendor/tge14`), so the 1.2 versus 1.3
  label changes no MVP result. The INV-PLATFORM-002 owner clarification compiles Torque C++ in only where a piece
  cannot be reproduced, and none has been found so far.
- **Trigger to resume.** Either (a) T-022 resumes (see its Triage), because the engine-base ADR needs Q1, or (b) a
  port task finds that the two reference trees disagree on a function it ports, and the disagreement can be
  settled only by knowing the release.
- **Unchanged.** Oracle, Attempts 1/3, the owner questions above. Q1 in `research/open-questions.md` stays open.

## Note (2026-10-30, re-architect): Q1 answered as far as evidence allows; still deferred

- **Status: still deferred, stays in `open/`.** The owner has no SDK ("use the closest available open-source
  version"). Q1 is answered in `research/engine-version.md` ("1.2 versus 1.3: settled as far as evidence allows",
  "Open-source Torque"): pre-1.4 is now cited by GarageGames' TDN 1.4 feature list, and string literals favour the
  1.2 tree 65 to 7. 1.3 stays a `HYPOTHESIS`. The closest open-source version is Torque 3D (MIT).
- **Why the oracle can't pass now.** It needs at least 3 cited 1.2 → 1.3 rows. No such list was found: both trees'
  `engine.changelog.txt` stop at 1.2, the GarageGames changelist URL has only a 2002 Wayback snapshot, the TDN mirror
  has no 1.3 page, and no TGE 1.3 tree is on GitHub. The 2005 "TGE 1.2" archive at `git.skylar.tech` is 1.4. The
  oracle is unchanged, and the threshold is not lowered.
- **No decision depends on it.** ADR 0014 (Proposed) chooses no engine base and allows Torque 3D (MIT) as the only
  compiled C++, so T-022 no longer needs this task.
- **Trigger to resume.** A dated 1.2 → 1.3 change list or a 1.3 tree turns up (for example a later Wayback capture
  of `garagegames.com/docs/torque.sdk/changelist/`), or a port task finds the two reference trees disagree on a
  function and only the release can settle it.
- **Unchanged.** Attempts 1/3.
