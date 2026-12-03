import type { AtlasSource } from '@botzin/ui/atlases';

// The Classic in-match overlays the eleven HUD elements of T-413 do not cover: the lag icon, the crosshair and its
// target bar, the wind speed and its unit, the centre and bottom prints, and the markers of where the canvas draws the
// radar and the wind arrow. Drawn from the original's bitmaps and fonts in a centred 4:3 box (ADR 0018 Decision 4,
// T-141), laid out at the authored 800x600 and scaled by `box / 800` (ADR 0023, T-175). The bars, scores, balance,
// broadcast, clock, player list, chat, aim, power and tray are `@botzin/ui` elements now (`shell/match-hud/`, T-413).
// Props in, markup out; every value is a snapshot field copied through the store (INV-STRUCTURE-005). Mapping of
// controls to elements: `docs/research/play-gui.md`.
//
// The component runs once; every value below that reads `props` is a function, so each binding follows only the
// values it shows.
import { atlasIconStyle } from '@botzin/design-system/atlases';
import { createMemo, Show } from 'solid-js';

import type { MatchHud } from '../game-bus.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { gameFileUrl } from '../../engine/assets/game-files.ts';
import { printShown } from './center-print.ts';
import { CenterPrint } from './CenterPrint.tsx';
import {
  classicBox,
  frameStyle,
  GUI_SIZE,
  type Justify,
  placeStyle,
  px,
  type Rect,
  relativeRect,
  WIND_ARROW_RECT
} from './classic-layout.ts';
import { botHudShown, windSpeedText } from './classic-text.ts';
import { GuiText } from './gui-text.tsx';
import {
  CROSSHAIR,
  crosshairBar,
  crosshairIcon,
  crosshairShown,
  LAG_ICON_RECT,
  lagIconVisible
} from './hud-overlays.ts';
import { RADAR_RECT } from './radar-rule.ts';

/** What the overlays draw. */
export type PureClassicHudProps = {
  /** This machine's client id in a network match, or null when it plays every client (`botHudShown`). */
  readonly localClient?: null | number | undefined;
  /** Whether the connection is local (never shows the lag icon, `serverConnection.cs:21-22`); the default is local. */
  readonly localConnection?: boolean | undefined;
  /** The clients this page plays in a local match with CPU seats, or null when it plays every client (`botHudShown`). */
  readonly localSeats?: null | readonly number[] | undefined;
  readonly match: MatchHud | null;
  /** The stage size the frame fits, in CSS pixels. */
  readonly stage: { readonly height: number; readonly width: number };
  /** Original weapon crosshair cells delivered with the match HUD assets. */
  readonly weaponsAtlas?: AtlasSource | undefined;
};

/** A rectangle from the `.gui` extents. */
const rect = (left: number, top: number, width: number, height: number) =>
  ({ height, left, top, width }) satisfies Rect;

/** Authored controls of `script:base/client/ui/playGui.gui` (800x600), with the line of each `position`/`extent`. */
const CONTROLS = {
  windArrow: WIND_ARROW_RECT, // :312-318 GuiWindHud(WindDirection)
  windSpeed: rect(721, 470, 53, 28), // :391-392 GuiTextCtrl(WindSpeed)
  windUnit: rect(723, 492, 50, 28) // :404-405 GuiTextCtrl(WindSpeedUnit)
} as const;

/** `$SpeedUnit[0]`: the default unit name (`script:base/client/game.cs:43`); the factor is in `windSpeedText`. */
const SPEED_UNIT = { name: 'KM/H' } as const;

/** The dev server's original-image route (spec: docs/specs/release/versions.md#static-release-staging); production builds have none. */
const image = (name: string) => `url(${gameFileUrl(`hud/${name}`)})`;

// The controls are placed in the authored 800x600 frame (identity `relative` sizing); the frame is scaled to the box.
const box = GUI_SIZE;

/** The control's rectangle in the frame. */
const at = (control: Rect) => relativeRect(control, box);

/** One text control at an authored rectangle. */
const ControlText = (props: {
  readonly color: string;
  readonly control: Rect;
  readonly font: string;
  readonly justify: Justify;
  readonly testId?: string;
  readonly text: string;
}) => (
  <GuiText
    {...at(props.control)}
    color={props.color}
    font={props.font}
    justify={props.justify}
    testId={props.testId}
    text={props.text}
  />
);

/** A bitmap control: one of the original's images at a rectangle of the frame. */
const ClassicImage = (props: {
  readonly name: string;
  readonly rect: Rect;
  readonly testId?: string;
}) => (
  <div
    class="classic-image"
    data-testid={props.testId}
    style={{
      'background-image': image(props.name),
      ...placeStyle(props.rect)
    }}
  />
);

/** The Classic overlays for the current match values. */
export const PureClassicHud = (props: PureClassicHudProps) => {
  const outer = createMemo(() =>
    classicBox(props.stage.width, props.stage.height)
  );
  const wind = createMemo(() => props.match?.windSpeed ?? 0);
  // The crosshair shows only while the client controls the bot (`botControlled`).
  const hasBot = createMemo(() => {
    const { match } = props;

    return (
      match === null ||
      botHudShown(
        match.phase,
        match.turnClient,
        props.localClient ?? null,
        props.localSeats ?? null
      )
    );
  });
  // The crosshair and, over a target, its health bar (`crosshairShown`, `crosshairBar`).
  const icon = createMemo<string>((previous) =>
    props.match === null
      ? crosshairIcon(null)
      : crosshairIcon(props.match.weapon, previous)
  );
  const aim = createMemo(() => {
    const { match } = props;
    const crosshair = match?.crosshair;

    if (
      match === null ||
      crosshair === undefined ||
      !crosshairShown({
        botControlled: hasBot(),
        firstPerson: crosshair.firstPerson,
        mode: crosshair.mode
      })
    ) {
      return undefined;
    }

    return {
      bar:
        crosshair.targetHealth === null
          ? null
          : crosshairBar(crosshair.targetHealth),
      // GuiBitmapCtrl draws the profile border when its texture is absent (bin:0x538d41..0x538d76).
      iconStyle: (props.weaponsAtlas &&
        atlasIconStyle(
          props.weaponsAtlas.manifest,
          props.weaponsAtlas.urlFor?.(icon()) ?? props.weaponsAtlas.url,
          icon()
        )) ?? { border: '1px solid black', 'box-sizing': 'border-box' }
    };
  });
  const lag = createMemo(() =>
    lagIconVisible(
      props.localConnection ?? true,
      props.match?.lagging === true ? Number.POSITIVE_INFINITY : null
    )
  );

  return (
    <div
      class="classic-hud"
      data-testid="hud-classic"
      style={{
        ...placeStyle(outer()),
        'image-rendering': outer().scale === 1 ? 'pixelated' : 'auto'
      }}
    >
      <div class="classic-frame" style={frameStyle(outer())}>
        {/* `LagIcon` and `CrossHair` come before the top bar (`playGui.gui:117-148`): the bar, opaque there, covers the
          icon (`top.png` alpha is 255 over its 572,3 32x32 box). The bar is the match HUD layer's now, above this one. */}
        <Show when={lag()}>
          <ClassicImage
            name="lagIcon.png"
            rect={at(LAG_ICON_RECT)}
            testId="hud-lag-icon"
          />
        </Show>
        <Show when={aim()}>
          {(shown) => (
            <>
              <Show when={shown().iconStyle}>
                {(style) => (
                  <div
                    class="classic-image"
                    data-testid="hud-crosshair"
                    style={{
                      ...placeStyle(at(CROSSHAIR.rect)),
                      '--game-space-unit': '1px',
                      ...style()
                    }}
                  />
                )}
              </Show>
              <Show when={shown().bar}>
                {(bar) => (
                  <>
                    <div
                      class="classic-image"
                      data-testid="hud-crosshair-bar"
                      style={{
                        border: '1px solid rgb(255 153 0)',
                        'box-sizing': 'border-box',
                        ...placeStyle(bar().frame)
                      }}
                    />
                    <Show when={bar().fill}>
                      {(fill) => (
                        <div
                          class="classic-image"
                          style={{
                            background: 'rgb(0 255 0)',
                            ...placeStyle(fill())
                          }}
                        />
                      )}
                    </Show>
                  </>
                )}
              </Show>
            </>
          )}
        </Show>
        <div
          style={{
            left: px(outer().scale > 0 ? outer().left / outer().scale : 0),
            position: 'absolute',
            top: 0
          }}
        >
          {/* The arrow is a 3D shape the renderer draws into the canvas at this rectangle (T-157, `scenes/match/hud/wind-arrow.ts`);
          the element stays so the HUD and the tests know where it is and whether it shows. */}
          <Show when={wind() > 0}>
            <div
              aria-label={m.port_aria_wind_direction()}
              class="classic-wind"
              data-testid="hud-wind-arrow"
              style={placeStyle(at(CONTROLS.windArrow))}
            />
          </Show>
          {/* The radar is drawn into the canvas at this rectangle (T-160, `scenes/match/hud/radar.ts`); the element marks where. */}
          <div
            aria-label={m.port_aria_radar()}
            class="classic-image"
            data-testid="hud-radar"
            style={placeStyle(at(RADAR_RECT))}
          />
          <ControlText
            color="rgb(200 255 0)"
            control={CONTROLS.windSpeed}
            font="Pixel_Ex_New_19"
            justify="center"
            testId="hud-wind-speed"
            text={windSpeedText(wind())}
          />
          <ControlText
            color="rgb(200 255 0)"
            control={CONTROLS.windUnit}
            font="Pixel_Ex_New_10"
            justify="center"
            testId="hud-wind-unit"
            text={SPEED_UNIT.name}
          />
        </div>
        <Show when={props.match?.prints}>
          {(prints) => (
            <CenterPrint
              bottom={
                printShown(prints().bottom, props.match?.simMs ?? 0)
                  ? prints().bottom
                  : null
              }
              box={box}
              center={
                printShown(prints().center, props.match?.simMs ?? 0)
                  ? prints().center
                  : null
              }
            />
          )}
        </Show>
      </div>
    </div>
  );
};
