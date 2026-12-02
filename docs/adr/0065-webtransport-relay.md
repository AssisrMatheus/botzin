# 0065. HTTP/3 delivery for the optional match relay

> **Status:** Accepted, 2026-12-02, independent review of the wire mapping, mixed-client delivery, queue isolation and teardown.

## Context

ADR 0013 routes sealed envelopes through a shared room hub. An ordered WebSocket also orders disposable frames after losses. Browser WebTransport offers an ordered stream and independent datagrams between a browser and a server. [W3C WebTransport](https://www.w3.org/TR/webtransport/)

## Decision

Negotiate WebTransport on the configured secure relay endpoint before sending the room join. Both listeners use the same room membership, encryption protocol and queue limits. WebRTC remains the direct peer transport. Solo play uses the local simulation.

Use the Rust crate `wtransport` with its Ring TLS provider for HTTP/3 session establishment, origin checks, streams and datagram limits. A server can enable UDP on the same port as its WebSocket ingress using its certificate chain and private key. The wire mapping and fallback contract are in the [relay protocol](../specs/networking/relay-protocol.md#transport-and-encoding).

## Alternatives and consequences

Raw Quinn exposes QUIC streams and datagrams. It would also require implementing the browser’s HTTP/3 session negotiation and WebTransport stream association. Keeping WebSocket alone requires fewer dependencies and works on existing managed ingress, but packet loss can delay subsequent disposable inputs. WebSocket remains available on those deployments.

A hosted relay needs HTTP/3 WebTransport support and UDP reachability to use this path. A TCP-only deployment incurs the negotiation deadline on a browser whose UDP packets are silently dropped.
