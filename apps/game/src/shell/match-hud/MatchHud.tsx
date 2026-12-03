// spec: docs/specs/ui/hud.md#layout
// The Classic match HUD: the eleven elements of `@botzin/ui` (T-413), each fed by its container, anchored in a Classic
// scale layer (`@botzin/ui-behaviours`, ADR 0035). The layer spans the stage's height and the width of the largest
// centred 4:3 box (`frameFit`, ADR 0023), at base scale box / 800 times the user's multiplier from the bus, so on a
// stage taller than 4:3 the top bar sits at the stage's top and the bottom bar at its bottom; while it is up, the zoom
// keys step that multiplier (ADR 0035 Decision 4, option B, owner 2026-11-19). It mounts with the match (the first
// tick) and its containers with it; every listener ends with it.
import type { JSX } from '@solidjs/web';

import {
  frameFit,
  layerUnits,
  type StageMetrics
} from '@botzin/ui-behaviours/scale';
import { createUiScale } from '@botzin/ui-behaviours/solid';
import { AtlasesContext } from '@botzin/ui/atlases';
import { LocaleContext } from '@botzin/ui/locale';
import { MessagesContext } from '@botzin/ui/messages';
import { GameRoot } from '@botzin/ui/root';
import { getHotkeyManager } from '@tanstack/hotkeys';
import { createMemo, Show, untrack, useContext } from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { getLocale } from '../../../__generated__/paraglide/runtime.js';
import { createBusSignal } from '../bus-signals.ts';
import { ClassicMatchContext } from '../classic-menu/match-context.ts';
import { FeedbackButton } from '../FeedbackButton.tsx';
import { appHotkeys } from '../shortcuts/app-hotkeys.ts';
import { loadCustomHotkeys, saveCustomHotkeys } from '../shortcuts/bindings.ts';
import { HotkeysProvider } from '../shortcuts/HotkeysProvider.tsx';
import { ShortcutOverlay } from '../shortcuts/ShortcutOverlay.tsx';
import { AimDirectionContainer } from './AimDirectionContainer.tsx';
import { Anchored } from './Anchored.tsx';
import { createHudAtlases } from './atlases.ts';
import { ChatContainer } from './ChatContainer.tsx';
import { BAR_DROP } from './hud-layout.ts';
import { InventoryContainer } from './InventoryContainer.tsx';
import { LeaderboardContainer } from './LeaderboardContainer.tsx';
import { MotdContainer } from './MotdContainer.tsx';
import { PowerBarContainer } from './PowerBarContainer.tsx';
import { RoundTimerContainer } from './RoundTimerContainer.tsx';
import { ScoreContainer } from './ScoreContainer.tsx';
import { SideFills } from './SideFills.tsx';
import { TeamBalanceContainer } from './TeamBalanceContainer.tsx';

/**
 * A CSS pixel length.
 * @param value pixels
 * @returns the length
 */
const px = (value: number) => `${String(value)}px`;

/**
 * The Classic base: the 4:3 box's scale, box / 800 (ADR 0023).
 * @param metrics the stage's CSS size
 * @returns the base scale
 */
const classicBase = (metrics: StageMetrics) =>
  frameFit(metrics.cssWidth, metrics.cssHeight).scale;

/**
 * The HUD's box: the 4:3 fit's width, left and scale, over the stage's full height, so the layer's top and bottom
 * anchors land on the stage's edges when the stage is taller than 4:3 (at 4:3 or wider the fit's top is 0 and its
 * height the stage's: unchanged).
 * @param width the stage's CSS width
 * @param height the stage's CSS height
 * @returns the box
 */
const stageBox = (width: number, height: number) => ({
  ...frameFit(width, height),
  height,
  top: 0
});

/**
 * Mounts the Classic match HUD for one bus.
 * @param props the bus and, for a live spectator, their nickname
 * @param props.bus the shell's bus
 * @param props.spectatorName a live spectator's nickname: the HUD then is a player's, fed by the turn player's bot
 * (the bottom bar shows unless the free camera is on, and the chat then drops to the frame's bottom); its chat is the
 * public chat only, and it has the Escape menu but no shortcut hint
 * @returns the HUD's box, its scale layer and the elements, while a match runs
 */
export const MatchHud = (props: {
  readonly bus: GameBus;
  readonly spectatorName?: string | undefined;
}) => {
  const bus = untrack(() => props.bus);
  const owner = useContext(ClassicMatchContext);
  const inMatch = createBusSignal(bus, (state) => state.match !== null);
  const userScale = createBusSignal(bus, (state) => state.settings.userScale);
  // A spectator in the free camera has no bottom bar: it is the only view without one (a player never enters it).
  const barHidden = createBusSignal(
    bus,
    (state) => state.spectator?.freeCamera === true
  );
  const atlases = createHudAtlases();
  let root: HTMLElement | undefined;
  const scale = createUiScale({
    base: classicBase,
    /**
     * The stage the HUD's box fits: the shell's `main`.
     * @returns the stage, once mounted
     */
    stage: () => root?.parentElement ?? undefined,
    user: userScale,
    /**
     * Steps the user's multiplier on the bus for a zoom chord (option B of ADR 0035 Decision 4).
     * @param direction up, down, or back to 1
     */
    zoomKeys: (direction) => {
      if (getHotkeyManager().isScopeActive('global'))
        bus.dispatch({ direction, type: 'hud/step-scale' });
    }
  });
  const box = createMemo(() => {
    const metrics = scale.metrics();

    return metrics === undefined
      ? undefined
      : stageBox(metrics.cssWidth, metrics.cssHeight);
  });
  /** The box in CSS pixels of the stage: the layer inside it is zoomed, the box is not. */
  const boxStyle = createMemo((): JSX.CSSProperties => {
    const fitted = box();

    return fitted === undefined
      ? {}
      : {
          height: px(fitted.height),
          left: px(fitted.left),
          top: px(fitted.top),
          width: px(fitted.width)
        };
  });
  /** The layer: its size in its own units (`layerUnits`), which the zoom brings back to the box. */
  const layerStyle = createMemo((): JSX.CSSProperties => {
    const fitted = box();
    const effective = scale.scale();
    const units =
      fitted === undefined || effective === undefined
        ? undefined
        : layerUnits(fitted.width, fitted.height, effective);

    return {
      ...scale.attrs().style,
      '--classic-side-extension': px(
        fitted && effective ? fitted.left / effective : 0
      ),
      '--feedback-chat-bottom': px(barHidden() ? 0 : BAR_DROP),
      ...(units === undefined
        ? {}
        : { height: px(units.height), width: px(units.width) })
    };
  });

  return (
    <div
      class="match-hud"
      data-testid="hud-match-layer"
      ref={(element) => {
        root = element;
      }}
      style={boxStyle()}
    >
      <div
        class="match-hud-layer"
        data-feedback-in-chat={
          barHidden() || (box()?.left ?? 0) / (scale.scale() ?? 1) < 124
            ? ''
            : undefined
        }
        data-ui-scale-layer={scale.attrs()['data-ui-scale-layer']}
        data-ui-scaled={scale.attrs()['data-ui-scaled']}
        style={layerStyle()}
      >
        <Show when={owner ?? inMatch()}>
          <MessagesContext value={m}>
            <AtlasesContext value={atlases}>
              {/* ADR 0044: the elements follow the page locale's bars; the bars' look follows `<html lang>`. */}
              <LocaleContext value={getLocale}>
                <GameRoot
                  class="h-full w-full"
                  data-anchor-layer=""
                  preset="classic"
                  theme="original"
                >
                  <Show when={inMatch()}>
                    <SideFills barHidden={barHidden()} />
                    <div class="match-feedback-trigger pointer-events-auto absolute z-1">
                      <FeedbackButton />
                    </div>
                    <Anchored name="Score">
                      <ScoreContainer bus={bus} />
                    </Anchored>
                    <Anchored name="TeamBalance">
                      <TeamBalanceContainer bus={bus} />
                    </Anchored>
                  </Show>
                  <Anchored name="MOTDArea">
                    <MotdContainer bus={bus} scale={box()?.scale ?? 1} />
                  </Anchored>
                  <Show when={inMatch()}>
                    <Anchored name="RoundTimer">
                      <RoundTimerContainer bus={bus} />
                    </Anchored>
                    <Anchored name="GameLeaderboard">
                      <LeaderboardContainer bus={bus} />
                    </Anchored>
                  </Show>
                  <HotkeysProvider
                    scope="match"
                    appHotkeys={appHotkeys}
                    customHotkeys={loadCustomHotkeys()}
                    onCustomHotkeysChange={saveCustomHotkeys}
                  >
                    <ShortcutOverlay
                      scale={box()?.scale ?? 1}
                      spectator={props.spectatorName !== undefined}
                    />
                    <Show when={inMatch()}>
                      <ChatContainer
                        barHidden={barHidden()}
                        bus={bus}
                        spectatorName={props.spectatorName}
                      />
                    </Show>
                  </HotkeysProvider>
                  <Show when={inMatch() && !barHidden()}>
                    <Anchored name="AimDirection">
                      <AimDirectionContainer bus={bus} />
                    </Anchored>
                    <Anchored name="PowerBar">
                      <PowerBarContainer bus={bus} />
                    </Anchored>
                    <Anchored name="Inventory">
                      <InventoryContainer bus={bus} />
                    </Anchored>
                  </Show>
                </GameRoot>
              </LocaleContext>
            </AtlasesContext>
          </MessagesContext>
        </Show>
      </div>
    </div>
  );
};
