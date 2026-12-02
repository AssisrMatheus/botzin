# Match rendering, relay delivery and LAN play, 2026-12-02

> **Status:** Built

T-542 through T-548 implement the user’s rendering, transport and LAN requests. The Shopify skate-game research informed six presentation and transport changes. The user also requested lobby discovery with internet access disconnected. All work was developed in a checkout based on `4225e96a`.

## Rendering

- A world-space combat message owns one glyph-table layer and draws one rectangle plus its optional shadow. A GPU readback drew both 8×8 test glyphs with 64 pixels of their respective colors.
- Modern leg transitions capture outgoing and incoming ankle positions and solve again at the interpolated target. The midpoint regression checks segment length and foot orientation. Classic keeps its existing animation path.
- The loading screen's worker-owned activity canvas painted five distinct frames during a 650 ms main-thread stall. The match submits its roster through the live render pass even after a slow download exhausts its warm-up deadline.
- Modern lighting caches static sun depth in sixteen physical pages. GPU readback verified shadow, light, eviction fallback and idle residency. The documented ambient check passed four cases. The exploratory all-high sky irradiance probe missed its 0.15 minimum on both the base revision (0.06448) and this change (0.06436).
- The merged production bridge matched its original two draws within one channel level across 16,015 covered pixels on the RTX 3070.

## Networking

- Two WebTransport sessions and one WebSocket session joined the native relay together in Chromium. Both destinations received encrypted reliable and unreliable frames.
- The LAN companion advertised a waiting room over a private interface in an isolated network namespace. Two TLS clients joined, received distinct slots and derived the same private key. Chromium exchanged game frames over direct WebRTC using only local WSS signaling. With the default route removed, the local relay delivered all 12 reliable test frames and the unreliable samples. Both clients ran on one machine.
- A hosted WebTransport endpoint needs UDP and trusted TLS. LAN hosts need a locally staged release and a certificate trusted by participants. [Relay setup](../specs/networking/relay-protocol.md#operation) and [LAN setup](../specs/networking/lobby.md#offline-lan-play).

## Regression checks

Classic shot and tick-zero readbacks matched the RTX 3070 goldens exactly. Both WebRTC players agreed on all 745 confirmed ticks in a self-hosted match. The staged release completed its offline download, handled a second tab taking over and advanced solo play during a directory outage and after an offline reload. The Classic room-settings fixture now includes the original room-title control that owns the Share button.

## Local evidence

The test fixtures and readbacks live under `work/skate-relay-check`, `work/skate-glyph-check`, `work/skate-loader-check`, `work/skate-depth-oracle` and `work/skate-lan`. GPU evidence uses the local RTX 3070.
