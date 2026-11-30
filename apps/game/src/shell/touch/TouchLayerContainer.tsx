// spec: docs/specs/ui/touch.md#the-touch-layer
// The in-match touch layer of a touch-only device (design sections 3, 6 and 8): one absolutely placed root over the
// stage, under the HUD, that takes every finger. The recogniser (`pointers.ts`) turns the fingers into the controls'
// touch entries, reached through the port (`touch-port.ts`); this container owns the DOM side: the listeners (one set,
// made once), the floating stick (not while FIRE is held), FIRE, CANCEL and MENU from `@botzin/ui/touch`, the rotate hint on a phone held upright, and
// the HUD taps (player list, trajectory, chat, tray). Signals change only when the turn starts
// or ends, the stage changes size, the list opens or closes, or a finger lands on the stick; a move writes no signal
// and no DOM but the knob's transform, once per frame. `Game.tsx` loads this module only on a touch-only device.
import { inventorySlotLeft } from '@botzin/ui/hud/inventory';
import { MessagesContext } from '@botzin/ui/messages';
import { GameRoot } from '@botzin/ui/root';
import { RotateHint, TouchButton, TouchStick } from '@botzin/ui/touch';
import {
  createEffect,
  createMemo,
  createSignal,
  onSettled,
  Show,
  untrack,
  useContext
} from 'solid-js';

import type { GameBus } from '../game-bus.ts';
import type { InputModeState } from '../input/input-mode.ts';
import type { TouchPort } from './touch-port.ts';
import type { TouchTuningSlot } from './touch-tuning.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { createBusSignal } from '../bus-signals.ts';
import { ClassicMatchContext } from '../classic-menu/match-context.ts';
import { classicBox } from '../hud/classic-layout.ts';
import { botHudShown } from '../hud/classic-text.ts';
import { openChat } from '../match-hud/ChatContainer.tsx';
import './match-touch.css';
import { createRecognizer, type TouchSink } from './pointers.ts';
import {
  LAYOUT_FLOATS,
  showsRotateHint,
  touchLayout,
  ZONE,
  type ZoneId
} from './touch-layout.ts';
import { tuningOf } from './touch-tuning.ts';

/** The slot pitch and width of the tray, in frame units (`inventory.recipe.ts`). */
const SLOT_WIDTH = 34;

/**
 * The longest a cancel walks the bot back waiting for the charge to empty, in ms. Past it the trigger is let go anyway,
 * so a bot that cannot move (against a wall) fires rather than holding the trigger for ever.
 */
const CANCEL_TIMEOUT_MS = 600;

/**
 * A rectangle of the layout as an inline style.
 * @param layout the layout
 * @param zone the zone
 * @returns `left`, `top`, `width` and `height` in px
 */
const placeOf = (layout: Float32Array, zone: ZoneId) => {
  const at = zone * 4;
  const x0 = layout[at] ?? 0;
  const y0 = layout[at + 2] ?? 0;
  return {
    height: `${String((layout[at + 3] ?? 0) - y0)}px`,
    left: `${String(x0)}px`,
    top: `${String(y0)}px`,
    width: `${String((layout[at + 1] ?? 0) - x0)}px`
  };
};

/**
 * The touch layer.
 * @param props the bus, the port to the controls and the mount's tuning
 * @param props.bus the shell's bus
 * @param props.inputMode the page's input mode: in gamepad mode the layer hides and lets go of every finger
 * @param props.port the link to the attached controls
 * @param props.tuning the mount's slot for the thresholds and sizes the levers write (filled here when still empty)
 * @returns the layer
 */
export function TouchLayerContainer(props: {
  readonly bus: GameBus;
  readonly inputMode?: Pick<InputModeState, 'onChange'>;
  readonly port: TouchPort;
  readonly tuning: TouchTuningSlot;
}) {
  const bus = untrack(() => props.bus);
  const port = untrack(() => props.port);
  const tuning = tuningOf(untrack(() => props.tuning));
  const inputMode = untrack(() => props.inputMode);
  const owner = useContext(ClassicMatchContext);
  const ownTurn = createBusSignal(bus, (state) => {
    const { match } = state;
    return (
      match !== null &&
      match.phase === 'active' &&
      botHudShown(
        match.phase,
        match.turnClient,
        state.net?.client ?? null,
        state.localSeats
      )
    );
  });
  const listOpen = createBusSignal(
    bus,
    (state) => state.match?.playerList ?? false
  );
  const [stage, setStage] = createSignal<readonly [number, number]>([0, 0]);
  const [version, setVersion] = createSignal(0);
  const [stickShown, setStickShown] = createSignal(false);
  // FIRE is held: CANCEL shows on the left.
  const [firing, setFiring] = createSignal(false);
  // spec: docs/specs/ui/touch.md#cancel
  // A cancel in progress: [0] 1 while it walks the bot, [1] 1 once a charge was seen, [2] its deadline in ms.
  const cancelState = new Float64Array(3);
  let stopCancel: (() => void) | undefined;

  /**
   * Ends a cancel: the bot stops and, when asked, the trigger is let go (the charge is empty by then, so it fires
   * nothing; past the deadline it may fire).
   * @param release let go of the trigger
   */
  const endCancel = (release: boolean) => {
    if (cancelState[0] !== 1) return;
    cancelState[0] = 0;
    stopCancel?.();
    stopCancel = undefined;
    const controls = port.current();
    controls?.axes(0, 0);
    if (release) controls?.fire(false);
  };

  /** One tick of a cancel: a charge seen and then emptied, or the deadline, lets go of the trigger. */
  const cancelTick = () => {
    const { power } = bus.live;
    if (power > 0) cancelState[1] = 1;
    if (
      (power === 0 && cancelState[1] === 1) ||
      performance.now() >= (cancelState[2] ?? 0)
    )
      endCancel(true);
  };

  /**
   * CANCEL: the sim's only cancel is moving (`image.rs` Power to Moving empties the charge), so the bot walks back with
   * the trigger still held until the charge reads empty, then the trigger is let go; letting it go first would fire.
   */
  const cancel = () => {
    const controls = port.current();
    if (controls === null || cancelState[0] === 1) return;
    controls.scope(false);
    cancelState[0] = 1;
    cancelState[1] = bus.live.power > 0 ? 1 : 0;
    cancelState[2] = performance.now() + CANCEL_TIMEOUT_MS;
    controls.axes(0, -1);
    stopCancel = bus.subscribeLive(cancelTick);
  };
  const layout = new Float32Array(LAYOUT_FLOATS);
  // The stage's page offset, read on a resize only: a move never measures the DOM.
  const origin = new Float32Array(2);
  // The knob's offset waiting for the next frame.
  const knob = new Float32Array(2);
  let root: HTMLElement | undefined;
  let stickElement: HTMLElement | undefined;
  let knobElement: HTMLElement | undefined;
  let fireButton: HTMLButtonElement | undefined;
  let framePending = false;

  // The knob's transform as Typed OM values made once and rewritten in place; where the browser has no Typed OM
  // (Firefox) the frame writes one `transform` string instead, a residue of the DOM layer (design section 8).
  const knobX = typeof CSS !== 'undefined' && 'px' in CSS ? CSS.px(0) : null;
  const knobY = knobX === null ? null : CSS.px(0);
  const knobTransform =
    knobX !== null && knobY !== null && typeof CSSTransformValue === 'function'
      ? new CSSTransformValue([new CSSTranslate(knobX, knobY)])
      : null;

  /** Draws the knob at its offset: once per frame while the thumb moves. */
  const drawKnob = () => {
    framePending = false;
    if (knobElement === undefined) return;
    if (
      knobTransform !== null &&
      knobX !== null &&
      knobY !== null &&
      'attributeStyleMap' in knobElement
    ) {
      knobX.value = knob[0] ?? 0;
      knobY.value = knob[1] ?? 0;
      knobElement.attributeStyleMap.set('transform', knobTransform);
    } else {
      knobElement.style.transform = `translate(${String(knob[0])}px, ${String(knob[1])}px)`;
    }
  };

  /**
   * The nearest tray slot holding a weapon to a stage x.
   * @param x the stage x
   * @returns the slot, or -1 when the tray is empty
   */
  const nearestSlot = (x: number) => {
    const count = bus.getState().match?.tray.length ?? 0;
    const [width, height] = untrack(stage);
    const box = classicBox(width, height);
    const units = (x - box.left) / box.scale;
    let best = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let slot = 0; slot < count; slot += 1) {
      const centre = inventorySlotLeft(slot, true) + SLOT_WIDTH / 2;
      const distance = Math.abs(centre - units);
      if (distance < bestDistance) {
        best = slot;
        bestDistance = distance;
      }
    }
    return best;
  };

  const sink: TouchSink = {
    /** Forwards the stick output. */
    axes: (x, y) => port.current()?.axes(x, y),
    /** Drops the charge (CANCEL while FIRE is held). */
    cancel,
    /** Forwards the trigger; holding it aims down the sight, as the held `E`. */
    fire: (down) => {
      const controls = port.current();
      if (down) {
        controls?.scope(true);
        controls?.fire(true);
      } else {
        controls?.fire(false);
        controls?.scope(false);
      }
    },
    /** Marks FIRE pressed and shows CANCEL while it is. */
    firePressed: (on) => {
      setFiring(on);
      fireButton?.toggleAttribute('data-pressed', on);
      if (on && typeof navigator.vibrate === 'function') navigator.vibrate(10);
    },
    /** Forwards free look. */
    freeLook: (on) => port.current()?.freeLook(on),
    /** Forwards a jump. */
    jump: () => port.current()?.jump(),
    /** Handles a long press on a HUD box. */
    longPress: (zone) => {
      if (zone === ZONE.chat) openChat('team');
      else if (zone === ZONE.inventory) port.current()?.nextBot();
    },
    /** Forwards a look step. */
    look: (dx, dy) => port.current()?.look(dx, dy),
    /** Hides the stick. */
    stickHide: () => {
      setStickShown(false);
      knob[0] = 0;
      knob[1] = 0;
      drawKnob();
    },
    /** Moves the knob. */
    stickKnob: (dx, dy) => {
      knob[0] = dx;
      knob[1] = dy;
      if (!framePending) {
        framePending = true;
        requestAnimationFrame(drawKnob);
      }
    },
    /** Shows the stick. */
    stickShow: (x, y) => {
      stickElement?.style.setProperty('--touch-stick-x', `${String(x)}px`);
      stickElement?.style.setProperty('--touch-stick-y', `${String(y)}px`);
      setStickShown(true);
    },
    /** Handles a swipe on a HUD box. */
    swipe: (zone, direction) => {
      if (zone === ZONE.inventory) port.current()?.cycle(direction);
    },
    /** Handles a tap on a HUD box. */
    tap: (zone, x) => {
      const controls = port.current();
      if (zone === ZONE.score || zone === ZONE.leaderboard)
        controls?.togglePlayerList();
      else if (zone === ZONE.aim) controls?.toggleTrajectory();
      else if (zone === ZONE.chat) openChat('all');
      else if (zone === ZONE.inventory) {
        const slot = nearestSlot(x);
        if (slot >= 0) controls?.equip(slot);
      }
    },
    /** Forwards a zoom rung. */
    zoom: (direction) => port.current()?.zoom(direction)
  };
  const recognizer = createRecognizer(sink, layout, tuning.recognizer);

  /**
   * MENU: the menu's Escape (`ClassicMatchContext.escape`, design section 3 row 7); a match page without the menu gets
   * the Escape key's press and release, as a keyboard would send them.
   */
  const escape = () => {
    if (owner !== null) {
      owner.escape();
      return;
    }
    for (const type of ['keydown', 'keyup'])
      window.dispatchEvent(
        new KeyboardEvent(type, {
          bubbles: true,
          code: 'Escape',
          key: 'Escape'
        })
      );
  };

  /** Lays the zones out again for the stage, the list and FIRE's size. */
  const relayout = () => {
    const [width, height] = untrack(stage);
    touchLayout(width, height, untrack(listOpen), layout, tuning.fireSize);
    setVersion((value) => value + 1);
  };

  const rotate = createMemo(() => showsRotateHint(...stage()));
  /** The style of a zone's element, after every layout. */
  const place = (zone: ZoneId) => {
    version();
    return placeOf(layout, zone);
  };
  /** The tuned opacities and FIRE's size, as token overrides on the root. */
  const tokens = createMemo(() => {
    version();
    return {
      '--game-touch-fire-size': `${String(tuning.fireSize)}px`,
      '--game-touch-opacity-active': String(tuning.activeOpacity),
      '--game-touch-opacity-idle': String(tuning.idleOpacity)
    };
  });

  createEffect(
    () => [listOpen(), stage()] as const,
    () => {
      relayout();
    }
  );
  createEffect(
    () => [ownTurn(), version()] as const,
    ([mine]) => {
      recognizer.setFlags(mine, mine, mine && tuning.stick);
      if (!mine) endCancel(true);
    }
  );
  createEffect(rotate, (upright) => {
    if (upright) recognizer.reset();
  });

  onSettled(() => {
    const element = root;
    const stageElement = element?.parentElement;
    if (element === undefined || stageElement == null) return undefined;
    let longPress: ReturnType<typeof setTimeout> | undefined;
    /** Turns a held press into a long press when its time is up. */
    const expire = () => {
      recognizer.expire(performance.now());
    };
    /** Measures the stage once per resize. */
    const measure = () => {
      const rect = stageElement.getBoundingClientRect();
      origin[0] = rect.left;
      origin[1] = rect.top;
      setStage([rect.width, rect.height]);
    };
    /**
     * A finger landed.
     * @param event the pointer event
     */
    const onDown = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') return;
      const x = event.clientX - (origin[0] ?? 0);
      const y = event.clientY - (origin[1] ?? 0);
      let zone = recognizer.down(event.pointerId, x, y, event.timeStamp);
      if (zone === -1) {
        // Every slot is held by fingers whose lift never arrived: start again.
        recognizer.reset();
        zone = recognizer.down(event.pointerId, x, y, event.timeStamp);
      }
      // MENU is a native button: its click needs the lift on it, so the root does not capture that finger.
      if (zone !== ZONE.menu && zone !== -1) {
        try {
          element.setPointerCapture(event.pointerId);
        } catch {
          // A pointer the browser does not know as active (a synthetic event) cannot be captured; it still works.
        }
      }
      if (zone === ZONE.chat || zone === ZONE.inventory) {
        clearTimeout(longPress);
        longPress = setTimeout(expire, tuning.recognizer.longPressMs + 1);
      }
    };
    /**
     * A finger moved.
     * @param event the pointer event
     */
    const onMove = (event: PointerEvent) => {
      recognizer.move(
        event.pointerId,
        event.clientX - (origin[0] ?? 0),
        event.clientY - (origin[1] ?? 0)
      );
    };
    /**
     * A finger lifted, or the browser took it.
     * @param event the pointer event
     */
    const onUp = (event: PointerEvent) => {
      recognizer.up(
        event.pointerId,
        event.clientX - (origin[0] ?? 0),
        event.clientY - (origin[1] ?? 0),
        event.timeStamp,
        event.type !== 'pointerup'
      );
    };
    const viewport = window.visualViewport;
    /** Lifts the chat line above the on-screen keyboard, in the HUD layer's zoomed units. */
    const keyboard = () => {
      if (viewport === null) return;
      const covered = Math.max(
        0,
        window.innerHeight - viewport.height - viewport.offsetTop
      );
      const [width, height] = untrack(stage);
      const scale = classicBox(width, height).scale || 1;
      stageElement.style.setProperty(
        '--touch-keyboard',
        `${String(covered / scale)}px`
      );
    };
    viewport?.addEventListener('resize', keyboard);
    const resize =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(measure)
        : undefined;
    resize?.observe(stageElement);
    // An orientation change resizes the window; a browser without a resize observer still follows it.
    window.addEventListener('resize', measure);
    measure();
    tuning.onChange = relayout;
    element.addEventListener('pointerdown', onDown);
    element.addEventListener('pointermove', onMove, { passive: true });
    element.addEventListener('pointerup', onUp);
    element.addEventListener('pointercancel', onUp);
    element.addEventListener('lostpointercapture', onUp);
    // A touch-only device starts with the player list closed (design section 10, OPEN 2): each new controller, once.
    let closedFor: unknown = null;
    /** Closes the list of a newly attached controller. */
    const closeList = () => {
      const controls = port.current();
      if (controls !== null && controls !== closedFor) {
        closedFor = controls;
        controls.setPlayerList(false);
      }
    };
    closeList();
    const stopPort = port.subscribe(closeList);
    // spec: docs/specs/ui/gamepad.md#input-mode
    // The pad was used: the layer hides (CSS under `html[data-input-mode='gamepad']`) and lets go of every finger. The
    // listener runs inside the mode switch, before the pad's own actions of that poll, and the touch reset releases
    // only the touch layer's hold on the trigger, so it never releases a trigger the pad just pressed.
    // spec: docs/specs/ui/touch.md#hud-taps
    // The chat log scrolls natively under a vertical drag (`touch-action: pan-y`, `match-touch.css`), so it takes its
    // own fingers above the layer; a tap on it still opens the chat line and a long press the team line. The browser
    // cancels the pointer once it starts a scroll, which ends the tap.
    const chatPress = new Float64Array([Number.NaN, 0, 0]);
    let chatPressId = -1;
    let chatHold: ReturnType<typeof setTimeout> | undefined;
    /** Ends the press on the chat log. */
    const endChatPress = () => {
      chatPressId = -1;
      clearTimeout(chatHold);
    };
    /**
     * A finger on the chat log.
     * @param event the pointer event
     */
    const onLogDown = (event: PointerEvent) => {
      if (
        event.pointerType === 'mouse' ||
        !(event.target instanceof Element) ||
        event.target.closest("[data-hud-element='ChatWindow'] [role='log']") ===
          null
      )
        return;
      chatPressId = event.pointerId;
      chatPress[1] = event.clientX;
      chatPress[2] = event.clientY;
      clearTimeout(chatHold);
      chatHold = setTimeout(() => {
        if (chatPressId === -1) return;
        endChatPress();
        openChat('team');
      }, tuning.recognizer.longPressMs);
    };
    /**
     * A finger on the chat log moved: past the slop it is a scroll, not a tap.
     * @param event the pointer event
     */
    const onLogMove = (event: PointerEvent) => {
      if (event.pointerId !== chatPressId) return;
      if (
        Math.hypot(
          event.clientX - (chatPress[1] ?? 0),
          event.clientY - (chatPress[2] ?? 0)
        ) > tuning.recognizer.slop
      )
        endChatPress();
    };
    /**
     * A finger on the chat log lifted: a tap opens the chat line.
     * @param event the pointer event
     */
    const onLogUp = (event: PointerEvent) => {
      if (event.pointerId !== chatPressId) return;
      endChatPress();
      if (event.type === 'pointerup') openChat('all');
    };
    stageElement.addEventListener('pointerdown', onLogDown);
    stageElement.addEventListener('pointermove', onLogMove, { passive: true });
    stageElement.addEventListener('pointerup', onLogUp);
    stageElement.addEventListener('pointercancel', onLogUp);
    const stopMode = inputMode?.onChange((next) => {
      if (next !== 'gamepad') return;
      recognizer.reset();
      port.current()?.reset();
    });
    return () => {
      stopMode?.();
      endChatPress();
      stageElement.removeEventListener('pointerdown', onLogDown);
      stageElement.removeEventListener('pointermove', onLogMove);
      stageElement.removeEventListener('pointerup', onLogUp);
      stageElement.removeEventListener('pointercancel', onLogUp);
      viewport?.removeEventListener('resize', keyboard);
      stageElement.style.removeProperty('--touch-keyboard');
      stopPort();
      resize?.disconnect();
      window.removeEventListener('resize', measure);
      clearTimeout(longPress);
      tuning.onChange = undefined;
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onUp);
      element.removeEventListener('lostpointercapture', onUp);
      recognizer.reset();
      endCancel(false);
      // The layer went away mid-match (a mouse was paired): the controls drop the camera latches a pinch set (blimp,
      // first person) along with the stick and the trigger, as the gamepad switch above does.
      port.current()?.reset();
    };
  });

  return (
    <MessagesContext value={m}>
      {/* A game root: the scope of the app's Tailwind and ui-sdk styles and of the tokens. */}
      <GameRoot
        aria-label={m.touch_aria_layer()}
        class="match-touch"
        data-rotate={rotate() ? '' : undefined}
        data-touch-layer=""
        preset="classic"
        ref={(element: HTMLDivElement) => {
          root = element;
        }}
        role="group"
        style={tokens()}
        theme="original"
      >
        <Show when={!rotate()}>
          <TouchStick
            knobRef={(element) => {
              knobElement = element;
              stickElement =
                element.closest<HTMLElement>('[data-touch-stick]') ?? undefined;
            }}
            shown={stickShown()}
          />
          <TouchButton
            buttonRef={(element) => {
              fireButton = element;
            }}
            kind="fire"
            shown={ownTurn()}
            style={place(ZONE.fire)}
          />
          <TouchButton
            kind="cancel"
            shown={firing()}
            style={place(ZONE.cancel)}
          />
          <TouchButton
            kind="menu"
            onClick={() => {
              escape();
            }}
            style={place(ZONE.menu)}
          />
        </Show>
        {/* A match the menu mounted shows the menu's own rotate hint; a match page alone shows this one. */}
        <Show when={rotate() && owner === null}>
          <RotateHint />
        </Show>
      </GameRoot>
    </MessagesContext>
  );
}
