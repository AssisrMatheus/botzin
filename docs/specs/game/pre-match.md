# Pre-match lobby

> **Status:** In progress

## Landing

The localized home page presents the player's party immediately. Starting a renderer, loading a map, contacting the directory and starting a match have independent lifetimes. A failed background leaves the menu usable. Each map has a repeatable camera and lineup position. Appearance changes and party membership update the scene on presentation time. Leaving it releases canvas resources and subscriptions.

## Player decisions

A player chooses a playable bot, idle pose and optional display weapon. Only the bot definition enters the match setup. Players invite a connected nickname into a party of up to three. The leader can queue for any combination of 1x1, 2x2 and 3x3 where the whole party fits on one side. A match fills both teams, keeps parties together and selects a map allowed by every party. An empty intersection leaves the participants waiting. Cancelling withdraws the party. A private match uses the chosen size and map and shares a code with its participants.

A new guest starts with zero points and an unranked display. The MOTD appears when configured. Settings include graphics and volume, persist locally and can be reached from each lobby panel. Controls expose keyboard focus, activation and Back so a future controller adapter can use the same actions.

## Match handoff

Participants start the same map, seed, bot definitions and ordered team roster. Each client controls its assigned slot. The room secret travels in the fragment. Explicit match, replay and diagnostic links keep their entry points. Local play works independently of directory availability.
