# T-010: Run the original client against a local OpenMASE

- **Goal:** G2
- **Agent:** human + re-analyst
- **Oracle:** the original client in Wine logs in, lists games and joins a match against the local OpenMASE
- **Attempts:** 0/3

## Objective

Log in to the original Botzin 1.17 client under Wine through a local OpenMASE, and reach a match.

## Done when

- [ ] OpenMASE built and running from `vendor/Botzin.OpenMASE/src` with a local `.env` (never edit the clone's tracked files)
- [ ] How the client finds the server documented: hostname, IP, hosts-file or config entry, with evidence
- [ ] Login, lobby and the master-server game list work; anything broken is listed
- [ ] A match can be hosted and joined (two clients, or client plus dedicated server)
- [ ] Steps written in `research/openmase.md`

## Notes / evidence

Ports from `.env.example`: MASE 33600/TCP, buddy 33650/TCP, heartbeat 27999, master server 28002/UDP.

## Questions

## Attempt log

## Triage (2026-10-30, re-architect)

**Decision: defer.** Not needed for the MVP.

- **Why.** Every MVP observation comes from the original offline. `-mase none` sets `$OfflineMode`
  (`script:main.cs:173 "$OfflineMode = 1"`), and the unmodified exe under Proton enters solo `world_1`. T-042, T-054
  and T-072 captured golden traces there. `SingleCannon` and a second bot were added by injected `Con::evaluate`
  (T-042, T-054), not by an OpenMASE session. The offline bot is `Bot01Shape` (`research/game-rules.md`, "MVP
  content"), the MVP bot. T-005 and T-028 no longer depend on this task (their Triage sections).
- **Trigger to resume.** Any of these: (a) post-MVP content that only MASE grants, such as bots other than `01`
  (bot12 is MASE item 24, `script:base/main.cs:610`), inventory or shop; (b) Q9, deciding what replaces login,
  lobby and shop; (c) a rule that needs two real clients on separate machines and that offline script injection
  cannot produce.
- **Unchanged.** Oracle, Attempts 0/3. Q7 is closed in `research/open-questions.md` (offline play works without
  OpenMASE).
