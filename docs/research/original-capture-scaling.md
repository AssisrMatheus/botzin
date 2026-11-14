# How the original's 1024x768 frames were scaled (T-306)

The T-229 frames of the original (`work/t-229/<map>/frames/*.png`) are 1024x768 screen grabs of Xvfb `:229`
(`work/t-229/provenance.md:12`); the game renders 800x600 (`prefs.cs` fullScreen 1, 800x600, same line). Anything
sized in pixels or by projected size therefore has to be rendered at 800x600 and scaled, not rendered at 1024x768.

## The scaler is bilinear

- **Not nearest:** no frame has repeated columns or rows (a 1.28 nearest stretch repeats 22% of them); measured by
  `work/t-306/dup.py`: 0.0 of columns and rows on `world_4/crater-rim` and three swamp frames.
- **Least-squares fit:** if `F = U(N)` for a known linear stretch `U` (800 to 1024 across, 600 to 768 down), the frame
  `F` can be explained by an 800x600 image `N`; the residual of the best `N` is the filter's misfit
  (`work/t-306/fit2.py`, `fit2.log`, PIL kernels as the candidate set, RMS in 8-bit levels, horizontal / vertical):

  | Frame                    | bilinear    | bicubic     | Lanczos     |
  | ------------------------ | ----------- | ----------- | ----------- |
  | world_4 crater-rim       | 0.124/0.116 | 0.215/0.255 | 0.730/0.920 |
  | swamp east-island        | 0.122/0.116 | 0.227/0.272 | 0.809/1.001 |
  | deadcolony bdb-lightning | 0.161/0.130 | 0.247/0.277 | 0.804/0.999 |

  Bilinear leaves only 8-bit rounding noise on all three maps and both axes; nearest and box leave 2.4.

- **Launch environment:** `work/t-229/run.py:43` sets no scaling variable (GE-Proton10-34 via `umu-run`,
  `PROTONFIXES_DISABLE=1`, no `WINE_FULLSCREEN_FSR` or integer-scaling switch), so the fullscreen blit runs at its
  default, which the fit says is a GL_LINEAR-style filter. The mechanism inside Proton is `HYPOTHESIS` (not read from
  its source); the filter is measured. (T-211's captures had an 800x600 window on the screen instead, with no
  scaling: `work/t-211/original/records/icecrack-real.json` `window.rect [112, 93, 800, 600]`; they are not scaled
  frames.)

The port's scaler is `resize` in `apps/game/e2e/map-capture.ts`: separable triangle filter at pixel centres, edges
clamped (PIL `BILINEAR` weights), rounded once at the end.
