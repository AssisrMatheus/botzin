# Lobby service and browser connection

> **Status:** Built

The [lobby protocol](../specs/networking/lobby.md) covers presence, invitations, intact parties, map and mode preferences, private codes, cancellation and confirmed launch assignments. The game shell owns the UI and match transition. The networking integration tests open separate WebSockets against the local service for each supported team size.
