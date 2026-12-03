import type { JSX } from '@solidjs/web';

import { MenuAction } from '@botzin/classic-menu/classic-menu-wasm';
// spec: docs/specs/ui/classic-menu.md#control-layout
import { ArrowButton } from '@botzin/ui/arrow-button';
import { Button } from '@botzin/ui/button';
import { Checkbox, type CheckboxTone } from '@botzin/ui/checkbox';
import { Gauge, GaugeFill, GaugeTrack } from '@botzin/ui/gauge';
import { LockToggle } from '@botzin/ui/lock-toggle';
import { ChannelButton, GuestIcon, MenuLayer, menuPart } from '@botzin/ui/menu';
import { FitLabel } from '@botzin/ui/text';
import {
  TextField,
  type TextFieldProfile,
  type TextFieldSurface
} from '@botzin/ui/text-field';
import { createMemo, Show } from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';
import { menuAction } from './commands.ts';
import { buttonLabels, meterLabels } from './labels.ts';
import {
  type MenuControl,
  type MenuLayouts,
  placeMenuControls
} from './layout.ts';
import { PRECISION_LABEL, withPrecisionRow } from './precision-row.ts';
import { withoutUpdateButton } from './server-list-bar.ts';

/** The shell supplies state-dependent values; a control is passive until the user acts on it. */
export type MenuBindings = {
  /** `shift`: the Shift key was held, which turns an attribute arrow's step of ten into one point. */
  readonly activate: (control: MenuControl, shift?: boolean) => void;
  readonly active: (control: MenuControl) => boolean;
  readonly change: (name: string, value: string) => void;
  readonly checked: (control: MenuControl) => boolean;
  readonly content: (control: MenuControl) => JSX.Element;
  /** Whether the player is a guest (no account session): the top bar marks the nickname (T-507). */
  readonly guest?: () => boolean;
  /** Optional room-name action, rendered inline with the title. */
  readonly roomShare?: () => JSX.Element;
  /** Sets a meter that has a stored percentage (the volume bars) from a pointer position. */
  readonly setMeter?: (control: MenuControl, percent: number) => void;
  readonly shown: (
    control: MenuControl,
    controls: readonly MenuControl[]
  ) => boolean;
  readonly text: (control: MenuControl) => string;
};

/** The Avatar screen's attribute numbers (`avatarMenuGui.gui`: `STVal`, `STValxp`, …), right-aligned GuiBotzin04. */
const avatarStatValue = /^(?:HT|ST|SP|IQ|DX)Val(?:xp)?$/u;

/** The bitmap sheet and offset are supplied by the loaded menu asset pack. */
const lobbyIcon =
  'pl-20 pr-1 text-[10px] before:absolute before:top-1/2 before:left-2 before:size-18 before:-translate-y-1/2 before:bg-(image:--classic-icon-sheet) before:bg-position-[var(--classic-icon-x)_0] before:bg-no-repeat disabled:before:opacity-35';

/** The menu asset name as the GUI wrote it, relative to the menu art folder. */
const bitmap = (c: MenuControl) =>
  c.fields.bitmap?.replace(/^\.\/menu\//u, '') ?? '';

/** Maps an original `GuiTextEditCtrl` profile name to its `TextField` typography preset. */
const textFieldProfile = (profile: string | undefined): TextFieldProfile => {
  if (profile === 'GuiBotzin01EditTextProfile') return 'chat';
  if (profile === 'GuiBotzin02eTextProfile') return 'digital-lg';
  if (profile === 'GuiBotzin02EditTextProfile') return 'digital';
  return 'body';
};

/** Original Botzin edit profiles are transparent over painted slots; stock `GuiTextEditProfile` is opaque. */
const textFieldSurface = (profile: string | undefined): TextFieldSurface =>
  profile === 'GuiTextEditProfile' ? 'inset' : 'embedded';

/** The localized label for the original input fields. */
const inputLabel = (name: string) => {
  if (name === 'txtgamepass') return m.menu_lock();
  if (name === 'txtgamename') return m.menu_name();
  if (name === 'FindID') return m.menu_player_id();
  if (name === 'FindNick') return m.menu_nickname();
  return m.menu_chat();
};

/** The check box look each original profile names (customProfiles.cs:186-201). */
const checkTone = (profile: string | undefined): CheckboxTone =>
  profile === 'GuiGLCheckBoxLobbyProfile'
    ? 'lobby'
    : profile === 'GuiGLCheckBoxWhiteProfile'
      ? 'login'
      : 'options';

/** The art an original `options/dec`, `options/inc` or `buddylist/b03` (close X) bitmap draws. */
const arrowOf = (image: string) =>
  image === 'buddylist/b03'
    ? ('close' as const)
    : image === 'options/dec'
      ? ('left' as const)
      : image === 'options/inc'
        ? ('right' as const)
        : undefined;

/** The volume bars are the only meters a click sets; the arrows beside them still step. */
const volumeMeters = new Set(['gvolume', 'ivolume', 'mvolume']);

/** The percentage under a pointer along a bar, 0 at its left edge and 100 at its right. */
const percentAt = (event: PointerEvent, bar: HTMLElement) => {
  const { left, width } = bar.getBoundingClientRect();
  return width > 0
    ? Math.max(
        0,
        Math.min(100, Math.round(((event.clientX - left) / width) * 100))
      )
    : 0;
};

// spec: docs/specs/ui/gamepad.md#outside-the-match
/** The controls a pad focuses first on their screen: the room list, the room's Ready, the new room's name. */
const padInitial = new Set(['GameLobbyReady', 'ServerList', 'txtgamename']);

/** Whether a pad focuses this control first: a named one, or Create on a room list with no room yet. */
const isPadInitial = (c: MenuControl) =>
  padInitial.has(c.name) ||
  c.fields.command === 'Canvas.pushDialog(CreateGameDlg);';

/** Commands that close a dialog without an action the menu maps to Back. */
const padCloseCommands = [
  'Canvas.popDialog(BuddyListDlg)',
  'Canvas.popDialog(FindContactsDlg)',
  'Canvas.popDialog(InGameDlg)',
  'Canvas.popDialog(KickPlayerDlg)'
];

/**
 * Whether a pad's B clicks this control: the screen's own Back (the original binds no Escape in menus) or a dialog's
 * close.
 * @param c the control
 * @returns the `data-pad-back` attribute, or undefined
 */
const padBack = (c: MenuControl) => {
  const command = c.fields.command ?? '';
  return menuAction(command)?.[0] === MenuAction.Back ||
    padCloseCommands.some((close) => command.startsWith(close))
    ? ''
    : undefined;
};

/** A progress control needs a finite DOM value even when its binding has no number. */
const progressValue = (text: string) => {
  const value = Number(text);
  return Number.isFinite(value) ? value : 0;
};

/** The game's dynamic data and UI SDK primitives, painted in original declaration order. */
export function MenuControls(props: {
  readonly artRoot: string;
  readonly bindings: MenuBindings;
  /** Selected avatar portrait shown beside the player name. */
  readonly botPortrait?: string | undefined;
  readonly file: string;
  readonly layouts: MenuLayouts;
}) {
  const source = createMemo(() => {
    const placed = placeMenuControls(
      props.layouts,
      props.file,
      props.artRoot.endsWith('/br')
    );
    if (props.file === 'optionsMenuGui.gui') return withPrecisionRow(placed);
    if (props.file === 'ServerListMenuGui.gui')
      return withoutUpdateButton(placed);
    return placed;
  });
  const shown = createMemo(() =>
    source().filter((control) => props.bindings.shown(control, source()))
  );
  /** Draws only the shell representation of one original control. */
  const render = (c: MenuControl) => {
    const image = bitmap(c);
    const label = buttonLabels[image];
    const art = `${props.artRoot}/${image}`;
    if (c.type === 'GuiBitmapButtonCtrl') {
      const card = image.startsWith('main_menu/');
      const caption = label?.() ?? c.name;
      const isToggle =
        c.fields.buttonType === 'ToggleButton' ||
        c.fields.buttonType === 'RadioButton';
      /** Reads toggle/radio state inside button props so room updates preserve control DOM identity. */
      const ariaPressed = () =>
        isToggle ? (props.bindings.checked(c) ? 'true' : 'false') : undefined;
      if (card)
        return (
          <div class="contents" data-pad-initial="">
            <ChannelButton
              label={caption}
              level={m.menu_level()}
              art={art}
              disabled={!props.bindings.active(c)}
              onClick={() => {
                props.bindings.activate(c);
              }}
            />
          </div>
        );
      const direction = arrowOf(image);
      // `block`: an empty inline-block sits on the slot's text baseline, and iOS Safari's taller line box pushed the
      // arrows (and the check box below) down out of their frames.
      if (direction !== undefined)
        return (
          <ArrowButton
            aria-label={caption}
            aria-pressed={ariaPressed()}
            class="pointer-events-auto block size-full"
            data-menu-art={image}
            data-pad-back={padBack(c)}
            direction={direction}
            disabled={!props.bindings.active(c)}
            onClick={(event: MouseEvent) => {
              props.bindings.activate(c, event.shiftKey);
            }}
          />
        );
      // creategameDlg.gui:66-82 `passlock`: a round padlock bitmap button with no text; the caption is only its name.
      if (image === 'common/popup/b03')
        return (
          <LockToggle
            aria-label={caption}
            aria-pressed={ariaPressed()}
            class="pointer-events-auto block size-full"
            data-menu-art={image}
            data-pad-back={padBack(c)}
            disabled={!props.bindings.active(c)}
            onClick={() => {
              props.bindings.activate(c);
            }}
          />
        );
      const icon = image.startsWith('lobby/b') && image !== 'lobby/b06';
      return (
        <Button
          aria-label={caption}
          data-menu-art={image}
          data-pad-back={padBack(c)}
          data-pad-tab={c.fields.buttonType === 'RadioButton' ? '' : undefined}
          aria-pressed={ariaPressed()}
          class={menuPart({
            class: icon
              ? lobbyIcon
              : /^options\/b0[1-5]$/u.test(image)
                ? 'px-5'
                : undefined,
            part: 'button'
          })}
          disabled={!props.bindings.active(c)}
          onClick={() => {
            props.bindings.activate(c);
          }}
          style={
            icon
              ? {
                  '--classic-icon-sheet': `url("${props.artRoot}/lobby/icons.png")`,
                  '--classic-icon-x':
                    String(-18 * (Number(image.slice(-2)) - 1)) + 'px'
                }
              : {}
          }
        >
          <FitLabel text={caption} />
        </Button>
      );
    }
    if (c.type === 'GuiCheckBoxCtrl')
      return (
        <Checkbox
          aria-label={
            c.name === 'GameLobbyWind' ? m.menu_wind() : m.menu_setting()
          }
          checked={props.bindings.checked(c)}
          class="pointer-events-auto block size-full"
          disabled={!props.bindings.active(c)}
          onCheckedChange={() => {
            props.bindings.activate(c);
          }}
          tone={checkTone(c.fields.profile)}
        />
      );
    if (c.type === 'GuiTextEditCtrl')
      return (
        <TextField
          aria-label={inputLabel(c.name)}
          class="classic-input pointer-events-auto"
          disabled={!props.bindings.active(c)}
          maxlength={Number(c.fields.maxLength ?? 255)}
          profile={textFieldProfile(c.fields.profile)}
          size="fill"
          surface={textFieldSurface(c.fields.profile)}
          type={c.fields.password === '1' ? 'password' : 'text'}
          value={props.bindings.text(c)}
          onValueChange={(next) => {
            props.bindings.change(c.name, next);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') props.bindings.activate(c);
          }}
        />
      );
    // Both localized backdrops include painted slots for the retired capture controls.
    if (image === 'options/bg_video' || image === 'options/bg_options') {
      const video = image === 'options/bg_video';
      return (
        <>
          <img
            alt=""
            class={menuPart({ part: 'backdrop' })}
            draggable="false"
            src={`${art}.png`}
          />
          <span
            aria-hidden="true"
            class="pointer-events-none absolute"
            style={{
              'background-image': `url("${art}.png")`,
              'background-position': video ? '-229px -243px' : '-80px -36px',
              height: video ? '26px' : '20px',
              left: video ? '229px' : '696px',
              top: video ? '152px' : '36px',
              width: video ? '390px' : '70px'
            }}
          />
        </>
      );
    }
    if (image.includes('/bg_'))
      return (
        <img
          alt=""
          class={menuPart({ part: 'backdrop' })}
          draggable="false"
          src={`${art}.png`}
        />
      );
    if (c.name === 'PlayerNick')
      return (
        <Button
          aria-label={m.menu_edit_nickname()}
          title={m.menu_edit_nickname()}
          class="pointer-events-auto flex h-full w-full justify-start gap-3 bg-transparent bg-none p-0 text-left font-game-heading text-[12px] leading-none shadow-none hover:underline"
          onClick={() => {
            props.bindings.activate(c);
          }}
        >
          <Show when={props.botPortrait}>
            {(portrait) => (
              <img
                alt=""
                class="h-full w-auto max-w-28 object-contain"
                decoding="async"
                loading="lazy"
                src={portrait()}
              />
            )}
          </Show>
          <span class="h-full min-w-0 flex-1" data-menu-value={c.name}>
            <FitLabel align="left" text={props.bindings.text(c)} />
          </span>
          <Show when={props.bindings.guest?.()}>
            <GuestIcon
              class="size-12 shrink-0"
              label={m.account_guest_badge()}
            />
          </Show>
          <span aria-hidden="true" class="shrink-0 text-[9px]">
            ✎
          </span>
        </Button>
      );
    // spec: docs/specs/ui/classic-menu.md#control-layout
    // The painted SENSITIVITY caption is dark navy Ozone capitals; the port-only Precision caption is set to match.
    if (c.name === PRECISION_LABEL)
      return (
        <span
          class="pointer-events-none block size-full font-game-menu-value text-[14px] leading-5 font-bold text-game-fg-display-dim uppercase"
          data-menu-value={c.name}
        >
          <FitLabel align="left" text={m.menu_precision()} />
        </span>
      );
    if (c.name === 'GameLobbyServerName')
      return (
        <div class="classic-room-title flex h-full w-full items-center justify-center gap-4">
          <span
            class={menuPart({ class: 'w-auto min-w-0', part: 'value' })}
            data-menu-value={c.name}
            data-profile={c.fields.profile}
            title={props.bindings.text(c)}
          >
            {props.bindings.text(c)}
          </span>
          {props.bindings.roomShare?.()}
        </div>
      );
    if (c.type === 'GuiTextCtrl')
      return (
        <span
          class={menuPart({ part: 'value' })}
          data-compact={
            c.name === 'GameLobbyBotName' && props.artRoot.endsWith('/br')
              ? ''
              : undefined
          }
          data-menu-value={c.name}
          title={props.bindings.text(c)}
          data-profile={c.fields.profile}
        >
          {props.file === 'optionsMenuGui.gui' ? (
            <FitLabel
              align={c.fields.profile?.includes('Center') ? 'center' : 'left'}
              text={props.bindings.text(c)}
            />
          ) : props.file === 'avatarMenuGui.gui' &&
            avatarStatValue.test(c.name) ? (
            // The 21 px points column cut three-digit values to an ellipsis; scale them to fit instead.
            <FitLabel align="right" text={props.bindings.text(c)} />
          ) : (
            props.bindings.text(c)
          )}
        </span>
      );
    if (c.type === 'GuiProgressCtrl') {
      // customProfiles.cs maps these controls to bulkprogress.png and avatarprogress.png.
      const pattern =
        c.fields.profile === 'GuiGLBulkProgressProfile'
          ? 'cargo'
          : c.fields.profile === 'GuiGLAvatarProgressProfile'
            ? 'avatar'
            : 'meter';
      const gauge = (
        <Gauge
          aria-label={meterLabels[c.name]?.() ?? m.menu_setting()}
          class={menuPart({
            class: pattern === 'meter' ? undefined : 'border-0',
            part: 'meter'
          })}
          pattern={pattern}
          max={100}
          value={progressValue(props.bindings.text(c))}
        >
          <GaugeTrack>
            <GaugeFill />
          </GaugeTrack>
        </Gauge>
      );
      const setMeter = props.bindings.setMeter;
      if (!setMeter || !volumeMeters.has(c.name)) return gauge;
      /** Clicking or dragging anywhere on the bar sets that percentage. */
      const set = (event: PointerEvent) => {
        setMeter(c, percentAt(event, event.currentTarget as HTMLElement));
      };
      return (
        <div
          class="pointer-events-auto size-full touch-none"
          data-menu-meter={c.name}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            set(event);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              set(event);
          }}
        >
          {gauge}
        </div>
      );
    }
    return props.bindings.content(c);
  };
  /** Wraps the controls a pad focuses first in a layout-free `data-pad-initial` stamp. */
  const renderStamped = (c: MenuControl) =>
    isPadInitial(c) ? (
      <div class="contents" data-pad-initial="">
        {render(c)}
      </div>
    ) : (
      render(c)
    );
  return <MenuLayer controls={shown()} renderControl={renderStamped} />;
}
