// The Classic HUD's text rules, shared by its markup (`PureClassicHud`) and by the container's "did anything it shows
// change" test (`hud-same.ts`), so the two cannot drift apart (T-158).
import type { TurnPhase } from '@botzin/snapshot/types';

/**
 * Radians to degrees with one decimal (`GuiAngleHud` text, `HYPOTHESIS` on the unit). No degree sign: the sign in the
 * boxes is part of `bottom.png`; the original draws it with no text at all while the HUD is blank
 * (`work/t-169/frames/hud-bottom.png`), and its digits carry none (`work/t-171/angle-zoom.png`).
 */
export const degrees = (radians: number) =>
  ((radians * 180) / Math.PI).toFixed(1);

/**
 * The direction box's text (`GuiAngleHud` axis 2, `bin:0x4e2ea0`, T-296). The original reads the control object's
 * transform (vtable +0x17c) and takes `A = atan2(-m[0][1], m[1][1])` (FPU `atan2`, 0x6a764a), which is the stored
 * rotation about z (`-rot` of `setTransform("0 0 1" rot)`, i.e. the port's `yaw`), wrapped to (-pi, pi]. Axis 2 then
 * prints `(-A * 180) / pi + 180: `-A * 180 / pi + 180`, with the constants read at 0x720e58 (double 180.0) and
 * 0x71fae8 (double pi), through `"%4.1f"` (0x7252d8). So the box reads `180 - degrees(wrapped yaw)`, in [0, 360).
 * Samples from the original's frames: rot -2.2 prints 53.9; rot -0.94 prints 126.1.
 */
export const directionDegrees = (yaw: number) =>
  (180 - (Math.atan2(Math.sin(yaw), Math.cos(yaw)) * 180) / Math.PI).toFixed(1);

/**
 * The turn clock's text: whole seconds left, two digits (`GuiClockHud` `format = "SS"`, `playGui.gui:200`; the original
 * prints `00` while no turn runs and `15` after, `work/t-169/frames/hud-bottom.png`; the zero pad is read from that
 * capture, the rounding up is a `HYPOTHESIS`).
 */
export const clockSeconds = (milliseconds: null | number) =>
  String(milliseconds === null ? 0 : Math.ceil(milliseconds / 1000)).padStart(
    2,
    '0'
  );

/**
 * Whether the client controls the turn bot, so the bot's HUD shows: its angle and direction (`GuiAngleHud` reads the
 * control object, which is the camera while a camera mode runs) and its tray (`clientCmdHideInv`). `onStartFire` runs
 * `processStageEnd`, which calls `focusOnObject` on the bot, and `GameConnection::focusOnObject` ends with
 * `commandToClient(%this, 'HideInv')` and `setControlObject(Camera)` (`script:base/server/game.cs:340-352`, `:850-864`);
 * the projectile's `onRemove` calls it again (`script:base/server/weapon.cs:224`). The sim's phases from `Releasing`
 * through `Ending` are exactly that span (`TurnPhase`); the next `nextTurn` is `Starting`. The original's frames show
 * both boxes and the slot icons blank from the shot to the next turn (`work/t-169/frames/hud-bottom.png`).
 */
export const botControlled = (phase: TurnPhase) =>
  phase !== 'ending' && phase !== 'flying' && phase !== 'releasing';

/**
 * Whether this client's bot HUD (tray, angle boxes, weapon name, crosshair) shows. `focusOnObject` sends `HideInv` to every
 * client it focuses (`script:base/server/game.cs:864`, `client/inventory.cs:60-64`, `PlayGui::hideInv` hides `InvDlg`),
 * and `nextTurn`'s `controlObject` focuses every client but the acting one (`game.cs:1040-1062`); so does `clientSpawn`
 * (`:517-540`). A tray is rebuilt only by `setInv`, which `Player::onInventory` sends solely when the player is the
 * client's control object (`script:base/server/player.cs:1497-1505`), and `GuiAngleHud` prints only for a Player control
 * object (`play-gui.md`, "HUD in flight"). A waiting client controls its Camera, so its tray, angles and weapon name
 * stay hidden: the bot HUD shows only for the turn client while the bot is controlled. There is no `ShowInv` command
 * (`grep ShowInv work/scripts/decompiled`: none). `localClient` is null when one machine plays every client (the
 * hot-seat and solo modes), where the HUD follows the turn client's view as before. `localSeats` names the clients a
 * local match with CPU seats lets this page play (the bus's `localSeats`: its people, none when it only watches CPUs),
 * so a CPU's turn shows as a remote player's turn does (spec: docs/specs/game/cpu-players.md#in-the-match-shell).
 * @param phase the turn phase
 * @param turnClient the client holding the turn, or null
 * @param localClient this machine's client in a network match, or null
 * @param localSeats the clients this page plays in a local match with CPU seats, or null when it plays every client
 * @returns whether the bot HUD shows
 */
export const botHudShown = (
  phase: TurnPhase,
  turnClient: null | number,
  localClient: null | number,
  localSeats: null | readonly number[] = null
) =>
  botControlled(phase) &&
  (turnClient === null ||
    (localClient === null
      ? localSeats === null || localSeats.includes(turnClient)
      : turnClient === localClient));

/**
 * Follows the turn holder's tray and aim for a spectator or a local CPU-only audience.
 * @param phase the turn phase
 * @param turnClient the turn holder
 * @param localClient the network client's seat
 * @param localSeats the human seats this page plays in a local CPU match
 * @param spectating whether the page joined as a spectator
 * @returns whether to draw the active bot's readouts
 */
export const botReadoutShown = (
  phase: TurnPhase,
  turnClient: null | number,
  localClient: null | number,
  localSeats: null | readonly number[],
  spectating: boolean
) =>
  spectating || (localClient === null && localSeats?.length === 0)
    ? botControlled(phase)
    : botHudShown(phase, turnClient, localClient, localSeats);

/**
 * The wind speed text: `mCeil(%ST * $SpeedUnit[$pref::speedUnit, factor] * 2.0)` with the default unit KM/H, factor 3.6
 * (`script:base/client/game.cs:52 "WindSpeed.setValue(mCeil(%ST * $SpeedUnit[$pref::speedUnit, factor] * 2.0))"`,
 * `:43-44`).
 */
export const windSpeedText = (speed: number) =>
  String(Math.ceil(speed * 3.6 * 2));
