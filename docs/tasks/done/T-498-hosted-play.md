# T-498: Public browser release and offline play

- **Goal:** G5 hosting
- **Oracle:** A fresh HTTPS browser downloads the game, reopens it without a network and plays locally. Two independent browser profiles discover the same room on the hosted build, enter a match and exchange inputs. Opening another tab closes the old session and automatically restores its active room or match. A temporary disconnect replaces the bulletin with connection status. A clean checkout stages the playable release and Wrangler accepts the Worker and its static files.

## Objective

Publish the game as an installable browser client. Keep simulation in the browser and use Cloudflare for static distribution and shared room services.

## Attempt log

- 2026-11-24, main session. The owner authorized distribution of the playable game. The existing production shell uses a separate room directory. Previous production match verification mounted an extra local development asset server. Building a self-contained static tree and exercising it over HTTPS are part of this task.

- Real-GPU staging verified a complete PWA download, offline solo ticks, room takeover, global and room chat, and a two-peer WebRTC match. The owner added bilingual original credits and Markdown in sent global and room messages to the acceptance criteria.

- 2026-11-24. Public release `2026-11-24-21.12.6` passed two complete real-browser cycles, one over WebRTC in a sandbox room and one over the encrypted relay in a normal room. Both included new-tab takeover, single and simultaneous refreshes, a disconnect, match chat, two rounds and room cleanup. The sandbox roster retained an operator-created bot after refresh. The clean build, offline download, localized credits and release configuration were independently reviewed. Cloudflare production deployment awaits account configuration.
