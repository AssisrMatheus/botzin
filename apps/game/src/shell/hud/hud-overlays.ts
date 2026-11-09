// The Classic HUD's small overlays T-175 left unported (T-176): the lag icon, the crosshair and the top-centre broadcast
// line. Each is one control of `script:base/client/ui/playGui.gui`; the rules are the scripts' and the stock engine's.
// Pure, so a Bun test states them. `script:` paths are under `work/scripts/decompiled/`.
import type { Rect } from './classic-layout.ts';

/** A rectangle from the `.gui` extents. */
const rect = (left: number, top: number, width: number, height: number) =>
  ({ height, left, top, width }) satisfies Rect;

/** `GuiBitmapCtrl(LagIcon)`: `position "572 3"`, `extent "32 32"`, `visible "0"`, `bitmap "./lagIcon.png"` (`playGui.gui:117-130`). */
export const LAG_ICON_RECT = rect(572, 3, 32, 32);

/** `$Pref::Net::LagThreshold` (`script:base/client/defaults.cs:15`), the `mLagThresholdMS` the engine's `detectLag` compares with. */
export const LAG_THRESHOLD_MS = 400;

/**
 * Whether the lag icon shows. Stock `GameConnection::detectLag` (`vendor/tge14/.../game/gameConnection.cc:1008-1027`) calls
 * `setLagIcon(true)` when `now - lastPacketTime > threshold` and `setLagIcon(false)` when it falls back; the script returns
 * early for a `local` connection and otherwise sets `LagIcon.setVisible(%state $= "true")` (`serverConnection.cs:16-26`),
 * and the icon is hidden again when the connection ends (`:139`). `sinceLastPacketMs` is null with no connection.
 * The engine's `detectLag` is stock `HYPOTHESIS` (the binary's is not decompiled here).
 */
export const lagIconVisible = (
  local: boolean,
  sinceLastPacketMs: null | number
) =>
  !local && sinceLastPacketMs !== null && sinceLastPacketMs > LAG_THRESHOLD_MS;

/**
 * `GuiCrossHairHud(CrossHair)`: `position "384 284"`, `extent "32 32"` and `center` sizing (the 32x32 bitmap stays at the
 * root's centre, 400,300), `visible "0"`, damage bar `damageRect "50 4"`, `damageOffset "0 32"`, orange frame
 * `1 0.6 0 1`, green fill `0 1 0 1` (`playGui.gui:131-148`).
 */
export const CROSSHAIR = {
  damageFillRgb: [0, 255, 0],
  damageFrameRgb: [255, 153, 0],
  damageOffset: { x: 0, y: 32 },
  damageRect: { height: 4, width: 50 },
  rect: rect(384, 284, 32, 32)
} as const;

/** The `$pref::TrajectoryMode` values (`script:base/client/default.bind.cs:332-360`, `defaults.cs:21`: 0 at start). */
export type TrajectoryMode = 0 | 1 | 2;

/** `updateTrajectoryMode`: `CrossHair.visible` is 1 for modes 0 and 1 and 0 for mode 2 (`default.bind.cs:344-360`). */
export const crosshairEnabled = (mode: TrajectoryMode) => mode !== 2;

/** `toggleTrajectoryHud`: 0, 1, 2, then back to 0 (`default.bind.cs:332-342`, bound to `T` per `difficulty-rooms.md`). */
export const nextTrajectoryMode = (mode: TrajectoryMode): TrajectoryMode =>
  mode === 2 ? 0 : mode === 0 ? 1 : 2;

/**
 * Whether the crosshair draws. The control's own `visible` (the mode) is the script's; the engine class adds the stock
 * `GuiCrossHairHud::onRender` guard (`vendor/tge14/.../game/fps/guiCrossHairHud.cc`): a connection, a control object that
 * is a Player or Vehicle, and `conn->isFirstPerson()`. The game starts in third person (`$firstPerson = 0`,
 * `default.bind.cs:4`, `:302`), so the bitmap shows only while first person is held (`setFirstPerson`, mouse button 1 or
 * `e`). The class matches the stock field list and layout (`bin:0x4e41ba`, fields at `+0xac`, `+0xbc`, `+0xcc`);
 * that its `onRender` is stock is a `HYPOTHESIS`, supported by the original's third-person frames drawing no crosshair
 * while `TrajectoryMode` is 0 (`work/t-175/a800-turn.png`: `CrossHair.visible = 1`, nothing at 400,300).
 */
export const crosshairShown = (input: {
  readonly botControlled: boolean;
  readonly firstPerson: boolean;
  readonly mode: TrajectoryMode;
}) => crosshairEnabled(input.mode) && input.botControlled && input.firstPerson;

/**
 * The crosshair bitmap of a mounted weapon: `CrossHair.setBitmap("base/client/ui/weapons/" @ strlwr(className) @ "_ch")`
 * (`script:base/client/playGui.cs:62-67`, `:87`). Before any weapon is mounted the control keeps its authored
 * `./weapons/grenadelauncher_ch` (`playGui.gui:143`).
 */
export const crosshairBitmap = (weapon: null | string) =>
  `weapons/${(weapon ?? 'grenadelauncher').toLowerCase()}_ch.png`;

/**
 * The crosshair's damage bar under a targeted named shape (stock `drawDamage`, `guiCrossHairHud.cc`): the frame is
 * `damageRect` wide, `rect.x -= width / 2` (integer) around the control's centre plus `damageOffset`; the fill sits one
 * pixel in, `trunc((width - 1) * share)` wide, and a fill of exactly 1 is drawn 2 wide. `share` is `1 - damage`, clamped.
 * Note it is `extent - 1`, not the nameplate's `- 2` (the stock function differs between the two controls).
 * `null` when nothing named is under the aim.
 */
export const crosshairBar = (share: number) => {
  const { damageOffset, damageRect, rect: control } = CROSSHAIR;
  const left =
    control.left +
    Math.trunc(control.width / 2) +
    damageOffset.x -
    Math.trunc(damageRect.width / 2);
  const top = control.top + Math.trunc(control.height / 2) + damageOffset.y;
  const clamped = Math.min(1, Math.max(0, share));
  const raw = Math.trunc((damageRect.width - 1) * clamped);
  const filled = raw === 1 ? 2 : raw;

  return {
    fill:
      filled > 0
        ? {
            height: damageRect.height - 1,
            left: left + 1,
            top: top + 1,
            width: filled
          }
        : null,
    frame: { height: damageRect.height, left, top, width: damageRect.width }
  };
};

/**
 * The broadcast line: a `GuiScrollCtrl` (`GuiGLScrollProfile`, both bars off) at `326 4`, `351 30` with a
 * `GuiMLTextCtrl(infoInGameBroadCastList)` at `1 1`, `350 14`, profile `GuiBotzin01EditTextProfile` (Tahoma 14, black)
 * (`playGui.gui:237-265`). Its text arrives only from the MASE server's public-message packet, which appends it on
 * its own line (`script:base/mase.cs:825-828`, `buddy.cs:274-277`; a message with colour byte 102 starts with `\x02`);
 * offline there is none, which is why the original's frames show an empty box.
 */
export const BROADCAST = {
  list: rect(1, 1, 350, 14),
  scroll: rect(326, 4, 351, 30)
} as const;

/** `infoInGameBroadCastList.addText`: the first message alone, later ones after a newline (`mase.cs:825-828`). */
export const broadcastText = (lines: readonly string[]) => lines.join('\n');
