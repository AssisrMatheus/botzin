# T-501 Share a Classic lobby

## Objective

Let a player copy a lobby link that a friend can open on their first visit.

## Oracle

Two fresh browser profiles open the ordinary Classic client. One creates a room and presses Share. Opening the copied URL must put the other profile on the same roster. Repeat with a locked room and verify admission requires its password.

## Attempt log

- The main session implemented clipboard sharing and reused the directory admission and guest-profile paths. Claude Sonnet drafted the browser test and a separate review identified a polling race and malformed-channel handling. The invite now looks up its own listing and validates the channel before opening it.
- The Classic harness passed both room cases on the real GPU using `--share`. It captured the URL passed to the Clipboard API and observed both seats in each browser.
