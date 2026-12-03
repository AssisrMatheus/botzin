# Texture review board

> **Status:** Built

The [texture mode of review-board](../../tooling/index.md#texture-and-material-review) reads the completed batch manifest.
The browser loads all candidate PNGs for the current source. A click commits the exact export path in SQLite and advances.
Back shows the previous selection, and reopening resumes at the first undecided source.

Checked the click, correction, completion and resume flow on a two-source copy of the export.

The alternate comparison view overlays the full-resolution reference and candidate with a draggable divider. Verified matching image bounds after zoom, divider dragging, arrow-key navigation, Space saving the exact candidate and advancing, and switching back to the grid on the disposable batch.

Comparison starts loading every candidate when the sheet opens and reuses those images when cycling. The divider accepts pointer dragging without taking focus. Up and Down adjust the divider from anywhere in comparison view.

Skip saves the nearest-neighbour export through the same selection flow in both views.

A and D also cycle comparison candidates backward and forward.

Candidate label wrapping preserves the comparison zoom and pan on narrow screens.

The left history drawer shows the chosen PNG and method in first-classification order. Revising a history entry returns to the pending texture. Verified bottom scroll, insertion order and return after a revision on a disposable batch.

Shift-clicking a history entry previews its method on the current texture. Approval saves the choice and advances.

Tab previews the last approved recipe and Q opens selection history.

Shift+A/D and Shift+Left/Right cycle Before through the current texture’s presets. Each sheet opens with the reference on the left and approval records After.
