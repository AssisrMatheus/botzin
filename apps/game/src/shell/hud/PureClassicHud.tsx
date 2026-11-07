// The Classic in-match HUD: the original's `playGui` controls, drawn from its own images and bitmap fonts in a
// centred 4:3 box (ADR 0018 Decision 4, T-141). Props in, markup out; every value is a snapshot field copied through
// the store (INV-STRUCTURE-005). Mapping of controls to elements: `docs/research/play-gui.md`.
import type { CSSProperties } from 'react';

import type { MatchHud } from '../game-bus.ts';

import {
  classicBox,
  progressWidth,
  type Rect,
  relativeRect
} from './classic-layout.ts';
import { GuiText } from './gui-text.tsx';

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
  team1: rect(9, 10, 53, 28), // :326-327 GuiTextCtrl(txtTeam1Players)
  team2: rect(97, 10, 53, 28), // :341-342 GuiTextCtrl(txtTeam2Players)
  top: rect(0, 0, 800, 40), // :157-158 GuiBitmapCtrl(top)
  turnClock: rect(716, -1, 48, 38), // :200-201 GuiClockHud(TurnClock)
  windArrow: rect(707, 389, 81, 81), // :367-368 GuiWindHud(WindDirection)
  windSpeed: rect(721, 470, 53, 28), // :391-392 GuiTextCtrl(WindSpeed)
  windUnit: rect(723, 492, 50, 28) // :404-405 GuiTextCtrl(WindSpeedUnit)
} as const;

/** `$SpeedUnit[0]`: the default unit and factor (`script:base/client/game.cs:44-45`). */
const SPEED_UNIT = { factor: 3.6, name: 'KM/H' } as const;

/** The dev server's original-image route (INV-ORIGINALS-002); production builds have none. */
const image = (name: string) =>
  import.meta.env.DEV ? `url(/__dev/hud/${name})` : undefined;

/** Pixel style of a rectangle inside the box. */
const place = ({ height, left, top, width }: Rect) =>
  ({ height, left, top, width }) satisfies CSSProperties;

/** Radians to degrees with one decimal and the degree sign (`GuiAngleHud` text, `HYPOTHESIS` on the unit). */
const degrees = (radians: number) =>
  `${((radians * 180) / Math.PI).toFixed(1)}°`;

/** The turn clock's text: whole seconds left (`GuiClockHud` `format = "SS"`, `HYPOTHESIS` on rounding up). */
const clockSeconds = (milliseconds: null | number) =>
  String(milliseconds === null ? 0 : Math.ceil(milliseconds / 1000));

/** The wind arrow's heading in degrees from the wind vector (`HYPOTHESIS`: the original's arrow is a 3D shape). */
const windHeading = ([x, y]: readonly [number, number, number]) =>
  (Math.atan2(x, y) * 180) / Math.PI;

/** The Classic HUD for one tick's match values. */
export const PureClassicHud = ({ match, stage }: PureClassicHudProps) => {
  const box = classicBox(stage.width, stage.height);
  /** The control's rectangle in the box. */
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

  return (
    <div className="classic-hud" data-testid="hud-classic" style={place(box)}>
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
        text: degrees(match?.pitch ?? 0)
      })}
      {text(CONTROLS.angleAxis2, {
        color: 'rgb(0 0 0)',
        font: 'Ozone_14',
        justify: 'right',
        testId: 'hud-direction',
        text: degrees(match?.yaw ?? 0)
      })}
      {wind > 0 ? (
        <svg
          aria-label="Wind direction"
          className="classic-wind"
          data-testid="hud-wind-arrow"
          style={place(arrow)}
          viewBox="-40 -40 80 80"
        >
          <g
            transform={`rotate(${String(windHeading(match?.windDirection ?? [0, 1, 0]))})`}
          >
            <path d="M0 -30 L16 8 L0 0 L-16 8 Z" fill="rgb(200 255 0)" />
          </g>
        </svg>
      ) : null}
      {text(CONTROLS.windSpeed, {
        color: 'rgb(200 255 0)',
        font: 'Pixel_Ex_New_19',
        justify: 'center',
        testId: 'hud-wind-speed',
        text: String(Math.ceil(wind * SPEED_UNIT.factor * 2))
      })}
      {text(CONTROLS.windUnit, {
        color: 'rgb(200 255 0)',
        font: 'Pixel_Ex_New_10',
        justify: 'center',
        text: SPEED_UNIT.name
      })}
      {match?.weapon === null || match === null ? null : (
        <div
          className="classic-slot"
          data-testid="hud-weapon"
          style={{
            ...place({
              ...inventory,
              left: inventory.left + relativeRect(rect(1, 0, 34, 41), box).left,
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
  );
};
