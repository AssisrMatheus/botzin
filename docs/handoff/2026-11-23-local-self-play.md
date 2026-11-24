# Local self-play, 2026-11-23

> **Status:** Built

Hosted two private rooms for the owner using the prepared pre-match lobby checkout at `65bcbabc`. Its match URL accepts a roster in player order, a bot count per player and a shared weapon list. The T3 Code environment-port preview opened the game on port 4321.

World 1 and Iceland each reached a playing relay session in two separate agent-browser sessions on the RTX 3070. Both clients saw two bots per team with the selected model for each team. The relay reported no desync during the checks.

The follow-up used one browser at `127.0.0.1:4321` and the other at `localhost:4321` with the same credentials and explicit relay endpoint. Both pairs started and recorded the room from the invite. Navigating from World 1 to Iceland reproduced the old room banner while both clients successfully entered Iceland. The banner came from the previous room's active-match record read during boot.

The LAN listener runs as `bz-self-play-lan.service` at `https://192.168.18.27:4321` using `work/self-play-lan/astro.config.mjs` and the existing certificate in `work/lan/`. Port 4321 already has a LAN-scoped firewall rule. The LAN listener proxies `/__match-relay` WebSocket upgrades to the same loopback relay used by the PC. The relay was restarted with the LAN HTTPS origin added to its allowlist.

World 1 and Iceland each started between the loopback page and the LAN HTTPS page in separate browser sessions on the PC. Chrome's per-site certificate exception enabled WebGPU and the encrypted relay on the LAN page. The MacBook itself was unavailable for verification.

The MacBook-only follow-up uses the same LAN HTTPS invite in both windows and explicitly names the allowed LAN relay. Both rooms started with two LAN clients on the host. An invite carrying the earlier PC relay override is refused by the LAN build.

The World 1 Portuguese follow-up adds the Inspector and the Ultra graphics lever values to the second window's URL. Both windows joined one room. The second matched every requested value and exposed the Inspector and 23 graphics controls.

The test browsers are closed. The LAN listener, the loopback game service `bz-self-play-game.service` and the loopback relay `bz-self-play-relay.service` were stopped at the owner's request. Ports 4321 and 8787 have no listeners.
