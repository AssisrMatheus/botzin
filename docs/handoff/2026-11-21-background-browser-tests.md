# Background browser tests

> **Status:** Built

The Plasma desktop applies a focus rule to the game harness's Chrome application class. A KWin script places each window on the secondary output by priority. A real-GPU probe opened one window on HDMI-A-1 with DP-3 primary. KWin reported it inactive, below other windows and unminimized. It rendered 31 animation frames in half a second. The browser skill includes the [desktop setup](../../.agents/skills/botzin-browser/SKILL.md#windows-behind-never-minimized).

Explicitly closing a session removes its cleanup lease. The closing hook claims each eligible commit once and stops scheduling suites at the first failure or invalid result.
