// The Classic in-match HUD: the original's `playGui` controls, drawn from its own images and bitmap fonts in a
// centred 4:3 box (ADR 0018 Decision 4, T-141), laid out at the authored 800x600 and scaled uniformly by `box / 800`
// like the original's window (ADR 0023, T-175). Props in, markup out; every value is a snapshot field copied through
// the store (INV-STRUCTURE-005). Mapping of controls to elements: `docs/research/play-gui.md`.
import type { CSSProperties, ReactNode } from 'react';

import type { MatchHud } from '../game-bus.ts';

import { printShown } from './center-print.ts';
import { CenterPrint } from './CenterPrint.tsx';
import { Chat, type ChatProps } from './Chat.tsx';
import {
  classicBox,
  frameStyle,
  GUI_SIZE,
  progressWidth,
  type Rect,
  relativeRect,
  WIND_ARROW_RECT
} from './classic-layout.ts';
import {
  botHudShown,
  clockSeconds,
  degrees,
  directionDegrees,
  mountedNameVisible,
  weaponName,
  windSpeedText
} from './classic-text.ts';
import { GuiText } from './gui-text.tsx';
import {
  BROADCAST,
  broadcastText,
  CROSSHAIR,
  crosshairBar,
  crosshairBitmap,
  crosshairShown,
  LAG_ICON_RECT,
  lagIconVisible
} from './hud-overlays.ts';
import { PlayerList } from './PlayerList.tsx';
import { RADAR_RECT } from './radar-rule.ts';
import { TRAY_SLOT_HEIGHT, TRAY_SLOT_WIDTH, traySlots } from './tray-slots.ts';

/** The stage size the frame fits, in CSS pixels. */
export type PureClassicHudProps = {
  /** The `infoInGameBroadCastList` lines (MASE public messages; none offline, T-176). */
  readonly broadcast?: readonly string[] | undefined;
  /** The chat log and message line (T-176); absent draws no chat. */
  readonly chat?: ChatProps | undefined;
  /**
   * The turn clock's text control, when the container draws it itself so a tick of the clock re-renders that control
   * alone (T-331, `ClassicHud`); absent, this HUD draws the clock from `match`.
   */
  readonly clock?: ReactNode;
  /** This machine's client id in a network match, or null when it plays every client (`botHudShown`). */
  readonly localClient?: null | number | undefined;
  /** Whether the connection is local (never shows the lag icon, `serverConnection.cs:21-22`); the default is local. */
  readonly localConnection?: boolean | undefined;
  readonly match: MatchHud | null;
  readonly stage: { readonly height: number; readonly width: number };
};

/** A rectangle from the `.gui` extents. */
const rect = (left: number, top: number, width: number, height: number) =>
  ({ height, left, top, width }) satisfies Rect;

/** Authored controls of `script:base/client/ui/playGui.gui` (800x600), with the line of each `position`/`extent`. */
const CONTROLS = {
  angleAxis0: rect(54, 556, 36, 14), // :250-251 GuiAngleHud axis 0
  angleAxis2: rect(54, 578, 36, 14), // :264-265 GuiAngleHud axis 2
  bottom: rect(0, 529, 800, 72), // :171-172 GuiBitmapCtrl(bottom)
  charge: rect(116, 560, 320, 28), // :187-188 GuiChargeProgressCtrl(Charge)
  equilibrio: rect(170, 15, 138, 18), // :278-279 GuiProgressCtrl(Equilibrio)
  inventory: rect(455, 552, 340, 41), // :350-351 GuiScrollCtrl(InvDlg)
  mountedName: rect(449, 513, 346, 19), // :371-377 GuiTextCtrl(MountedName)
  team1: rect(9, 10, 53, 28), // :326-327 GuiTextCtrl(txtTeam1Players)
  team2: rect(97, 10, 53, 28), // :341-342 GuiTextCtrl(txtTeam2Players)
  top: rect(0, 0, 800, 40), // :157-158 GuiBitmapCtrl(top)
  turnClock: rect(716, -1, 48, 38), // :200-201 GuiClockHud(TurnClock)
  windArrow: WIND_ARROW_RECT, // :312-318 GuiWindHud(WindDirection)
  windSpeed: rect(721, 470, 53, 28), // :391-392 GuiTextCtrl(WindSpeed)
  windUnit: rect(723, 492, 50, 28) // :404-405 GuiTextCtrl(WindSpeedUnit)
} as const;

/** The turn clock's text control without its text: the rectangle in the authored frame, and the style (`playGui.gui:200`). */
export const CLOCK_STYLE = {
  ...relativeRect(CONTROLS.turnClock, GUI_SIZE),
  color: 'rgb(0 0 0)',
  font: 'Ozone_38',
  justify: 'right',
  testId: 'hud-turn-clock'
} as const;

/** `$SpeedUnit[0]`: the default unit name (`script:base/client/game.cs:43`); the factor is in `windSpeedText`. */
const SPEED_UNIT = { name: 'KM/H' } as const;

/** The dev server's original-image route (INV-ORIGINALS-002); production builds have none. */
const image = (name: string) =>
  import.meta.env.DEV ? `url(/__dev/hud/${name})` : undefined;

/** Pixel style of a rectangle inside the box. */
const place = ({ height, left, top, width }: Rect) =>
  ({ height, left, top, width }) satisfies CSSProperties;

/** The Classic HUD for one tick's match values. */
export const PureClassicHud = ({
  broadcast,
  chat,
  clock,
  localClient = null,
  localConnection = true,
  match,
  stage
}: PureClassicHudProps) => {
  const outer = classicBox(stage.width, stage.height);
  // The controls are placed in the authored 800x600 frame (identity `relative` sizing); the frame is scaled to the box.
  const box = GUI_SIZE;
  /** The control's rectangle in the frame. */
  const at = (control: Rect) => relativeRect(control, box);
  /** One text control at an authored rectangle. */
  const text = (
    control: Rect,
    props: {
      readonly color: string;
      readonly font: string;
      readonly justify: 'center' | 'left' | 'right';
      readonly testId?: string;
      readonly text: string;
    }
  ) => <GuiText {...at(control)} {...props} />;
  const total = (match?.teamScores[0] ?? 0) + (match?.teamScores[1] ?? 0);
  // `script:base/server/game.cs:1316-1320`: DeathMatch `eq = team1 / total`, 0.5 with no points.
  const equilibrium =
    match === null || total <= 0 ? 0.5 : match.teamScores[0] / total;
  const charge = at(CONTROLS.charge);
  const balance = at(CONTROLS.equilibrio);
  const arrow = at(CONTROLS.windArrow);
  const inventory = at(CONTROLS.inventory);
  const wind = match?.windSpeed ?? 0;
  // The bot's angle boxes, tray and weapon name show only while the client controls the bot (`botControlled`).
  const hasBot =
    match === null || botHudShown(match.phase, match.turnClient, localClient);
  const crosshair = match?.crosshair;
  const aimed =
    match !== null &&
    crosshair !== undefined &&
    crosshairShown({
      botControlled: hasBot,
      firstPerson: crosshair.firstPerson,
      mode: crosshair.mode
    });
  const bar =
    aimed && crosshair.targetHealth !== null
      ? crosshairBar(crosshair.targetHealth)
      : null;
  const lag = lagIconVisible(
    localConnection,
    match?.lagging === true ? Number.POSITIVE_INFINITY : null
  );

  return (
    <div
      className="classic-hud"
      data-testid="hud-classic"
      style={{
        ...place(outer),
        imageRendering: outer.scale === 1 ? 'pixelated' : 'auto'
      }}
    >
      <div className="classic-frame" style={frameStyle(outer)}>
        {/* `LagIcon` and `CrossHair` are children before `top` (`playGui.gui:117-148`): the top bar, opaque there, covers
          the icon (`top.png` alpha is 255 over its 572,3 32x32 box), as the original's order does. */}
        {lag ? (
          <div
            className="classic-image"
            data-testid="hud-lag-icon"
            style={{
              backgroundImage: image('lagIcon.png'),
              ...place(at(LAG_ICON_RECT))
            }}
          />
        ) : null}
        {aimed ? (
          <>
            <div
              className="classic-image"
              data-testid="hud-crosshair"
              style={{
                backgroundImage: image(crosshairBitmap(match.weapon)),
                ...place(at(CROSSHAIR.rect))
              }}
            />
            {bar === null ? null : (
              <>
                <div
                  className="classic-image"
                  data-testid="hud-crosshair-bar"
                  style={{
                    border: '1px solid rgb(255 153 0)',
                    boxSizing: 'border-box',
                    ...place(bar.frame)
                  }}
                />
                {bar.fill === null ? null : (
                  <div
                    className="classic-image"
                    style={{
                      background: 'rgb(0 255 0)',
                      ...place(bar.fill)
                    }}
                  />
                )}
              </>
            )}
          </>
        ) : null}
        <div
          className="classic-image"
          style={{
            backgroundImage: image('top.png'),
            ...place(at(CONTROLS.top))
          }}
        />
        <div
          className="classic-image"
          style={{
            backgroundImage: image('bottom.png'),
            ...place(at(CONTROLS.bottom))
          }}
        />
        <div
          className="classic-image"
          data-testid="hud-balance"
          style={{
            backgroundImage: image('equilibrioprogress.png'),
            ...place({
              ...balance,
              width: progressWidth(balance.width, equilibrium)
            }),
            backgroundSize: `${String(balance.width)}px ${String(balance.height)}px`
          }}
        />
        <div
          className="classic-image"
          data-testid="hud-charge"
          style={{
            backgroundImage: image('powerbar.png'),
            ...place({
              ...charge,
              width: progressWidth(charge.width, match?.power ?? 0)
            }),
            backgroundSize: `${String(charge.width)}px ${String(charge.height)}px`
          }}
        />
        {/* `GuiScrollCtrl` + `GuiMLTextCtrl(infoInGameBroadCastList)` (`playGui.gui:237-265`): MASE broadcasts, none offline. */}
        <div
          className="chat-window"
          data-testid="hud-broadcast"
          style={place(at(BROADCAST.scroll))}
        >
          {broadcastText(broadcast ?? [])
            .split('\n')
            .filter((line) => line !== '')
            .map((line, index) => (
              <GuiText
                color="rgb(0 0 0)"
                font="Tahoma_14"
                height={14}
                justify="left"
                key={index}
                left={BROADCAST.list.left}
                text={line}
                top={BROADCAST.list.top + index * 14}
                width={BROADCAST.list.width}
              />
            ))}
        </div>
        {text(CONTROLS.team1, {
          color: 'rgb(255 0 0)',
          font: 'Ozone_24',
          justify: 'center',
          testId: 'hud-score-team1',
          text: String(match?.teamScores[0] ?? 0)
        })}
        {text(CONTROLS.team2, {
          color: 'rgb(255 255 255)',
          font: 'Ozone_24',
          justify: 'center',
          testId: 'hud-score-team2',
          text: String(match?.teamScores[1] ?? 0)
        })}
        {clock ??
          text(CONTROLS.turnClock, {
            ...CLOCK_STYLE,
            text: clockSeconds(match?.clockRemainingMs ?? null)
          })}
        {text(CONTROLS.angleAxis0, {
          color: 'rgb(0 0 0)',
          font: 'Ozone_14',
          justify: 'right',
          testId: 'hud-pitch',
          text: hasBot ? degrees(match?.pitch ?? 0) : ''
        })}
        {text(CONTROLS.angleAxis2, {
          color: 'rgb(0 0 0)',
          font: 'Ozone_14',
          justify: 'right',
          testId: 'hud-direction',
          text: hasBot ? directionDegrees(match?.yaw ?? 0) : ''
        })}
        {/* The arrow is a 3D shape the renderer draws into the canvas at this rectangle (T-157, `scenes/match/hud/wind-arrow.ts`);
          the element stays so the HUD and the tests know where it is and whether it shows. */}
        {wind > 0 ? (
          <div
            aria-label="Wind direction"
            className="classic-wind"
            data-testid="hud-wind-arrow"
            style={place(arrow)}
          />
        ) : null}
        {/* The radar is drawn into the canvas at this rectangle (T-160, `scenes/match/hud/radar.ts`); the element marks where. */}
        <div
          aria-label="Radar"
          className="classic-image"
          data-testid="hud-radar"
          style={place(at(RADAR_RECT))}
        />
        {text(CONTROLS.windSpeed, {
          color: 'rgb(200 255 0)',
          font: 'Pixel_Ex_New_19',
          justify: 'center',
          testId: 'hud-wind-speed',
          text: windSpeedText(wind)
        })}
        {text(CONTROLS.windUnit, {
          color: 'rgb(200 255 0)',
          font: 'Pixel_Ex_New_10',
          justify: 'center',
          text: SPEED_UNIT.name
        })}
        {match !== null &&
        hasBot &&
        mountedNameVisible(match.simMs, match.weaponNameUntilMs)
          ? text(CONTROLS.mountedName, {
              color: 'rgb(181 255 2)', // GuiBotzin04aRightColorTextProfile (`customProfiles.cs:463-466`)
              font: 'FFF_Galaxy_Bold_12', // GuiBotzin04TextProfile `FFF Galaxy Bold` 12 (`:447-452`)
              justify: 'right',
              testId: 'hud-mounted-name',
              text: weaponName(match.weapon)
            })
          : null}
        {match?.prints === undefined ? null : (
          <CenterPrint
            bottom={
              printShown(match.prints.bottom, match.simMs)
                ? match.prints.bottom
                : null
            }
            box={box}
            center={
              printShown(match.prints.center, match.simMs)
                ? match.prints.center
                : null
            }
          />
        )}
        {chat === undefined ? null : <Chat {...chat} />}
        {match?.playerList === true ? (
          <PlayerList box={box} clients={match.clients} />
        ) : null}
        {traySlots(match?.tray, hasBot).map((slot, index) => {
          // The mounted slot keeps the ids the first tray had; the others are numbered.
          const ids = slot.mounted
            ? { ammo: 'hud-ammo-count', slot: 'hud-slot', tray: 'hud-weapon' }
            : {
                ammo: `hud-tray-${String(index)}-ammo`,
                slot: `hud-tray-${String(index)}-slot`,
                tray: `hud-tray-${String(index)}`
              };
          const cell = relativeRect(
            rect(slot.left, 0, TRAY_SLOT_WIDTH, TRAY_SLOT_HEIGHT),
            box
          );

          return (
            <div
              className="classic-slot"
              data-testid={ids.tray}
              key={index}
              style={{
                ...place({
                  ...inventory,
                  left: inventory.left + cell.left,
                  width: cell.width
                }),
                backgroundImage: image(slot.bitmap)
              }}
            >
              <GuiText
                color="rgb(255 255 255)"
                font="04B_03_8"
                height={18}
                justify="left"
                left={4}
                testId={ids.slot}
                text={slot.label}
                top={-3}
                width={12}
              />
              <GuiText
                color="rgb(0 0 0)"
                font="04B_03_8"
                height={18}
                justify="right"
                left={13}
                testId={ids.ammo}
                text={slot.ammoText}
                top={-3}
                width={18}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};
