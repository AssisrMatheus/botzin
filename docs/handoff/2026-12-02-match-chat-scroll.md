# Match chat visibility

The player HUD filled its five visible rows with the welcome, join and match-start messages. In a Chrome layout fixture, later chat and kill lines fell below the clipped edge. The revised layout shows the newest five rows and supports paging back to the welcome message and forward again. The three ChatWindow component tests pass.

Wheel and touch scrolling expose older messages. New lines follow the bottom unless the reader is hovering over the log and has scrolled up. Leaving the log resumes live updates.
