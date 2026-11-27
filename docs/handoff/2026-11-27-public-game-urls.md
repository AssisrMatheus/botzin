# Public game URLs

The root loading screen selects the saved or negotiated language. Both locale URLs accept a dated client pin. Omitting the pin selects the stable channel. The Cloudflare Worker and local release server serve the immutable locale page behind the public URL. Public entries fetch the network first. The host adds a localized migration link to older public pages, including archived clients. [Locale routes](../specs/game/i18n.md#routes)

Match URLs carry the round ID. Classic restores settings and seat credentials through directory admission. Standalone games recover their setup from the current tab’s history entry.

A local Cloudflare Worker served two dated clients. Reopening the same root in a headed browser followed each change of the stable pointer, and the archived Portuguese menu migrated to the latest Portuguese page. The solo and two-player relay harnesses passed, including refresh, tab takeover and return to the room after two rounds.
