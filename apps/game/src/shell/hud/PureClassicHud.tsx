// The Classic in-match HUD: the original's `playGui` controls, drawn from its own images and bitmap fonts in a
// centred 4:3 box (ADR 0018 Decision 4, T-141), laid out at the authored 800x600 and scaled uniformly by `box / 800`
// like the original's window (ADR 0023, T-175). Props in, markup out; every value is a snapshot field copied through
// the store (INV-STRUCTURE-005). Mapping of controls to elements: `docs/research/play-gui.md`.
//
// The component runs once; every value below that reads `props` is a function, so each binding follows only the
// values it shows (a new clock text updates the clock's text and nothing else).
import { createMemo, For, Show } from 'solid-js';

import type { MatchHud } from '../game-bus.ts';

import { printShown } from './center-print.ts';
import { CenterPrint } from './CenterPrint.tsx';
import { Chat, type ChatProps } from './Chat.tsx';
import {
  classicBox,
  frameStyle,
  GUI_SIZE,
  type Justify,
  placeStyle,
  progressWidth,
  px,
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
   * The turn clock's text, when the container follows the clock on its own (`ClassicHud`, from the per-tick live values,
   * T-331); absent, this HUD draws the clock from `match`.
   */
  readonly clockText?: string | undefined;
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

/** The turn clock's text control without its text: the style (`playGui.gui:200`). */
export const CLOCK_STYLE = {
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

/** A progress control: its image cut to the value's width, at the full control's size. */
const ClassicProgress = (props: {
  readonly control: Rect;
  readonly name: string;
  readonly testId: string;
  readonly value: number;
}) => {
  const control = createMemo(() => at(props.control));

  return (
    <div
      class="classic-image"
      data-testid={props.testId}
      style={{
        'background-image': image(props.name),
        ...placeStyle({
          ...control(),
          width: progressWidth(control().width, props.value)
        }),
        'background-size': `${px(control().width)} ${px(control().height)}`
      }}
    />
  );
};

/** The Classic HUD for the current match values. */
export const PureClassicHud = (props: PureClassicHudProps) => {
  const outer = createMemo(() =>
    classicBox(props.stage.width, props.stage.height)
  );
  const total = createMemo(
    () => (props.match?.teamScores[0] ?? 0) + (props.match?.teamScores[1] ?? 0)
  );
  // `script:base/server/game.cs:1316-1320`: DeathMatch `eq = team1 / total`, 0.5 with no points.
  const equilibrium = createMemo(() => {
    const { match } = props;

    return match === null || total() <= 0 ? 0.5 : match.teamScores[0] / total();
  });
  const inventory = at(CONTROLS.inventory);
  const wind = createMemo(() => props.match?.windSpeed ?? 0);
  // The bot's angle boxes, tray and weapon name show only while the client controls the bot (`botControlled`).
  const hasBot = createMemo(() => {
    const { match } = props;

    return (
      match === null ||
      botHudShown(match.phase, match.turnClient, props.localClient ?? null)
    );
  });
  // The crosshair and, over a target, its health bar (`crosshairShown`, `crosshairBar`).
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
      bitmap: crosshairBitmap(match.weapon)
    };
  });
  const lag = createMemo(() =>
    lagIconVisible(
      props.localConnection ?? true,
      props.match?.lagging === true ? Number.POSITIVE_INFINITY : null
    )
  );
  const broadcastLines = createMemo(() =>
    broadcastText(props.broadcast ?? [])
      .split('\n')
      .filter((line) => line !== '')
  );
  const mountedName = createMemo(() => {
    const { match } = props;

    return match !== null &&
      hasBot() &&
      mountedNameVisible(match.simMs, match.weaponNameUntilMs)
      ? weaponName(match.weapon)
      : undefined;
  });
  const slots = createMemo(() => traySlots(props.match?.tray, hasBot()));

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
        {/* `LagIcon` and `CrossHair` are children before `top` (`playGui.gui:117-148`): the top bar, opaque there, covers
          the icon (`top.png` alpha is 255 over its 572,3 32x32 box), as the original's order does. */}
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
              <ClassicImage
                name={shown().bitmap}
                rect={at(CROSSHAIR.rect)}
                testId="hud-crosshair"
              />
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
        <ClassicImage name="top.png" rect={at(CONTROLS.top)} />
        <ClassicImage name="bottom.png" rect={at(CONTROLS.bottom)} />
        <ClassicProgress
          control={CONTROLS.equilibrio}
          name="equilibrioprogress.png"
          testId="hud-balance"
          value={equilibrium()}
        />
        <ClassicProgress
          control={CONTROLS.charge}
          name="powerbar.png"
          testId="hud-charge"
          value={props.match?.power ?? 0}
        />
        {/* `GuiScrollCtrl` + `GuiMLTextCtrl(infoInGameBroadCastList)` (`playGui.gui:237-265`): MASE broadcasts, none offline. */}
        <div
          class="chat-window"
          data-testid="hud-broadcast"
          style={placeStyle(at(BROADCAST.scroll))}
        >
          <For each={broadcastLines()} keyed={false}>
            {(line, index) => (
              <GuiText
                color="rgb(0 0 0)"
                font="Tahoma_14"
                height={14}
                justify="left"
                left={BROADCAST.list.left}
                text={line()}
                top={BROADCAST.list.top + index * 14}
                width={BROADCAST.list.width}
              />
            )}
          </For>
        </div>
        <ControlText
          color="rgb(255 0 0)"
          control={CONTROLS.team1}
          font="Ozone_24"
          justify="center"
          testId="hud-score-team1"
          text={String(props.match?.teamScores[0] ?? 0)}
        />
        <ControlText
          color="rgb(255 255 255)"
          control={CONTROLS.team2}
          font="Ozone_24"
          justify="center"
          testId="hud-score-team2"
          text={String(props.match?.teamScores[1] ?? 0)}
        />
        <ControlText
          {...CLOCK_STYLE}
          control={CONTROLS.turnClock}
          text={
            props.clockText ??
            clockSeconds(props.match?.clockRemainingMs ?? null)
          }
        />
        <ControlText
          color="rgb(0 0 0)"
          control={CONTROLS.angleAxis0}
          font="Ozone_14"
          justify="right"
          testId="hud-pitch"
          text={hasBot() ? degrees(props.match?.pitch ?? 0) : ''}
        />
        <ControlText
          color="rgb(0 0 0)"
          control={CONTROLS.angleAxis2}
          font="Ozone_14"
          justify="right"
          testId="hud-direction"
          text={hasBot() ? directionDegrees(props.match?.yaw ?? 0) : ''}
        />
        {/* The arrow is a 3D shape the renderer draws into the canvas at this rectangle (T-157, `scenes/match/hud/wind-arrow.ts`);
          the element stays so the HUD and the tests know where it is and whether it shows. */}
        <Show when={wind() > 0}>
          <div
            aria-label="Wind direction"
            class="classic-wind"
            data-testid="hud-wind-arrow"
            style={placeStyle(at(CONTROLS.windArrow))}
          />
        </Show>
        {/* The radar is drawn into the canvas at this rectangle (T-160, `scenes/match/hud/radar.ts`); the element marks where. */}
        <div
          aria-label="Radar"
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
          text={SPEED_UNIT.name}
        />
        <Show when={mountedName()}>
          {(name) => (
            <ControlText
              color="rgb(181 255 2)" // GuiBotzin04aRightColorTextProfile (`customProfiles.cs:463-466`)
              control={CONTROLS.mountedName}
              font="FFF_Galaxy_Bold_12" // GuiBotzin04TextProfile `FFF Galaxy Bold` 12 (`:447-452`)
              justify="right"
              testId="hud-mounted-name"
              text={name()}
            />
          )}
        </Show>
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
        <Show when={props.chat}>{(chat) => <Chat {...chat()} />}</Show>
        <Show when={props.match?.playerList === true ? props.match : null}>
          {(match) => <PlayerList box={box} clients={match().clients} />}
        </Show>
        <For each={slots()} keyed={false}>
          {(slot, index) => {
            // The mounted slot keeps the ids the first tray had; the others are numbered.
            const ids = createMemo(() =>
              slot().mounted
                ? {
                    ammo: 'hud-ammo-count',
                    slot: 'hud-slot',
                    tray: 'hud-weapon'
                  }
                : {
                    ammo: `hud-tray-${String(index)}-ammo`,
                    slot: `hud-tray-${String(index)}-slot`,
                    tray: `hud-tray-${String(index)}`
                  }
            );
            const cell = createMemo(() =>
              relativeRect(
                rect(slot().left, 0, TRAY_SLOT_WIDTH, TRAY_SLOT_HEIGHT),
                box
              )
            );

            return (
              <div
                class="classic-slot"
                data-testid={ids().tray}
                style={{
                  ...placeStyle({
                    ...inventory,
                    left: inventory.left + cell().left,
                    width: cell().width
                  }),
                  'background-image': image(slot().bitmap)
                }}
              >
                <GuiText
                  color="rgb(255 255 255)"
                  font="04B_03_8"
                  height={18}
                  justify="left"
                  left={4}
                  testId={ids().slot}
                  text={slot().label}
                  top={-3}
                  width={12}
                />
                <GuiText
                  color="rgb(0 0 0)"
                  font="04B_03_8"
                  height={18}
                  justify="right"
                  left={13}
                  testId={ids().ammo}
                  text={slot().ammoText}
                  top={-3}
                  width={18}
                />
              </div>
            );
          }}
        </For>
      </div>
    </div>
  );
};
