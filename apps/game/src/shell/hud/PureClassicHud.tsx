// The Classic in-match HUD: the original's `playGui` controls, drawn from its own images and bitmap fonts in a
// centred 4:3 box (ADR 0018 Decision 4, T-141), laid out at the authored 800x600 and scaled uniformly by `box / 800`
// like the original's window (ADR 0023, T-175). Props in, markup out; every value is a snapshot field copied through
// the store (INV-STRUCTURE-005). Mapping of controls to elements: `docs/research/play-gui.md`.
import type { CSSProperties } from 'react';

import type { MatchHud } from '../game-bus.ts';

import { printShown } from './center-print.ts';
import { CenterPrint } from './CenterPrint.tsx';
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
  botControlled,
  clockSeconds,
  degrees,
  mountedNameVisible,
  weaponName,
  windSpeedText
} from './classic-text.ts';
import { GuiText } from './gui-text.tsx';
import { playerListRows } from './player-list.ts';
import { PlayerList } from './PlayerList.tsx';
import { RADAR_RECT } from './radar-rule.ts';

/** The stage size the frame fits, in CSS pixels. */
export type PureClassicHudProps = {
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

/** `$SpeedUnit[0]`: the default unit name (`script:base/client/game.cs:43`); the factor is in `windSpeedText`. */
const SPEED_UNIT = { name: 'KM/H' } as const;

/** The dev server's original-image route (INV-ORIGINALS-002); production builds have none. */
const image = (name: string) =>
  import.meta.env.DEV ? `url(/__dev/hud/${name})` : undefined;

/** Pixel style of a rectangle inside the box. */
const place = ({ height, left, top, width }: Rect) =>
  ({ height, left, top, width }) satisfies CSSProperties;

/** The Classic HUD for one tick's match values. */
export const PureClassicHud = ({ match, stage }: PureClassicHudProps) => {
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
  const hasBot = match === null || botControlled(match.phase);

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
        {text(CONTROLS.turnClock, {
          color: 'rgb(0 0 0)',
          font: 'Ozone_38',
          justify: 'right',
          testId: 'hud-turn-clock',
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
          text: hasBot ? degrees(match?.yaw ?? 0) : ''
        })}
        {/* The arrow is a 3D shape the renderer draws into the canvas at this rectangle (T-157, `renderer/wind-arrow.ts`);
          the element stays so the HUD and the tests know where it is and whether it shows. */}
        {wind > 0 ? (
          <div
            aria-label="Wind direction"
            className="classic-wind"
            data-testid="hud-wind-arrow"
            style={place(arrow)}
          />
        ) : null}
        {/* The radar is drawn into the canvas at this rectangle (T-160, `renderer/radar.ts`); the element marks where. */}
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
        {match?.playerList === true ? (
          <PlayerList box={box} rows={playerListRows(match.clients)} />
        ) : null}
        {match?.weapon === null || match === null || !hasBot ? null : (
          <div
            className="classic-slot"
            data-testid="hud-weapon"
            style={{
              ...place({
                ...inventory,
                left:
                  inventory.left + relativeRect(rect(1, 0, 34, 41), box).left,
                width: relativeRect(rect(1, 0, 34, 41), box).width
              }),
              backgroundImage: image(
                `weapons/${match.weapon.toLowerCase()}_d.png`
              )
            }}
          >
            <GuiText
              color="rgb(255 255 255)"
              font="04B_03_8"
              height={18}
              justify="left"
              left={4}
              testId="hud-slot"
              text="1"
              top={-3}
              width={12}
            />
            <GuiText
              color="rgb(0 0 0)"
              font="04B_03_8"
              height={18}
              justify="right"
              left={13}
              testId="hud-ammo-count"
              text={String(match.ammo ?? 0)}
              top={-3}
              width={18}
            />
          </div>
        )}
      </div>
    </div>
  );
};
