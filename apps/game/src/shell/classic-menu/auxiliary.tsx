// spec: docs/specs/ui/classic-menu.md#control-layout
import type { BuddyView, Contact } from '@botzin/classic-directory/contacts';
import type { ClassicMenuWasm } from '@botzin/classic-menu/classic-menu-wasm';
import type { JSX } from '@solidjs/web';

import { lanAddress } from '@botzin/transport/lan';
import { Button } from '@botzin/ui/button';
import { menuPart } from '@botzin/ui/menu';
import { createSignal, For, onCleanup, onSettled, Show } from 'solid-js';

import type { MenuControl } from './layout.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { currentBackend } from '../../engine/backends/backend.ts';
import {
  devicePreferences,
  watchPreferences,
  writePreferences
} from '../../engine/device-preferences.ts';
import { observeRefresh } from '../revalidation.ts';
import { HotkeysProvider } from '../shortcuts/HotkeysProvider.tsx';
import { ShortcutEditor } from '../shortcuts/ShortcutEditor.tsx';
import { buddyClient } from './buddy-client.ts';

/** The container owns navigation, guest name, edit fields, and the selected Rust options tab. */
export type AuxiliaryOptions = {
  field: (name: string) => string;
  module: Pick<ClassicMenuWasm, 'stepOption'>;
  nick: () => string;
  onGraphicsApplied?: () => void;
  report: (message: string) => void;
  tab: () => number;
};
const channels = ['master', 'music', 'sim'] as const;
/** The volume bars and the device preference each one sets. */
const volumeBars: Partial<Record<string, (typeof channels)[number]>> = {
  gvolume: 'sim',
  ivolume: 'music',
  mvolume: 'master'
};
const panels = ['videobtn', 'Audiobtn', 'Teclasbtn', 'Miscbtn'];
const resolutions = [50, 75, 100];
/** Matches original declarations without executing the embedded script. */
const hardware = (command: string) =>
  /^OptionVideoChange\(\$(?:graphic_list|bit_depth),/u.test(command);

/** Adapts original controls to owned browser resources. Tab transitions remain in the Rust menu. */
export function createAuxiliary(options: AuxiliaryOptions) {
  const [prefs, setPrefs] = createSignal(devicePreferences());
  onCleanup(watchPreferences(() => setPrefs(devicePreferences())));
  const [resolution, setResolution] = createSignal(
    devicePreferences().resolution
  );
  const [fullscreen, setFullscreen] = createSignal(
    Boolean(document.fullscreenElement)
  );
  /** Follow browser fullscreen changes, including Escape. */
  const syncFullscreen = () =>
    setFullscreen(Boolean(document.fullscreenElement));
  document.addEventListener('fullscreenchange', syncFullscreen);
  onCleanup(() => {
    document.removeEventListener('fullscreenchange', syncFullscreen);
  });
  const [book, setBook] = createSignal<BuddyView>({
    contacts: [],
    found: [],
    messages: [],
    requests: []
  });
  const [found, setFound] = createSignal<readonly Contact[]>([]);
  const [result, setResult] = createSignal('');
  const [contact, setContact] = createSignal('');
  const lifetime = new AbortController();
  onCleanup(() => {
    lifetime.abort();
  });
  /** A reply can arrive after the owning menu unmounts. */
  const isDisposed = () => lifetime.signal.aborted;
  const send = buddyClient(options.nick);
  let queue = Promise.resolve();
  /** Serializes poll replies with user commands to preserve mailbox and selection order. */
  const request = (op: string, fields: Record<string, string> = {}) => {
    const next = queue.then(async () => {
      if (isDisposed()) return;
      const value = await send(op, fields);
      if (isDisposed()) return;
      setBook(value);
      if (op === 'buddyFind') {
        setFound(value.found);
        setResult(value.found[0]?.id ?? '');
      }
      if (!value.contacts.some((row) => row.id === contact()))
        setContact(value.contacts[0]?.id ?? '');
    });
    queue = next.catch(() => undefined);
    return next;
  };
  const localNetwork =
    window.location.protocol === 'https:' &&
    lanAddress(window.location.hostname);
  const refreshBuddies = observeRefresh({
    /** An isolated LAN directory remains reachable without an internet route. */
    enabled: () => localNetwork || navigator.onLine,
    intervalMs: 30_000,
    /** Keep the guest discoverable within the directory's 90-second presence lease. */
    read: () => request('buddyPoll').catch(() => undefined),
    signal: lifetime.signal
  });
  onSettled(() => {
    void refreshBuddies();
  });
  /** Invite the highlighted guest. */
  const add = async () => {
    if (!result()) return;
    await request('buddyAdd', { target: result() });
    options.report(m.menu_buddy_requested());
  };
  /** Compose a private message to the selected contact. */
  const write = async (row: Contact) => {
    if (
      !row.online ||
      (row.playing &&
        !window.confirm(m.menu_buddy_interrupt({ name: row.nickname })))
    )
      return;
    const text = window
      .prompt(m.menu_buddy_message({ name: row.nickname }))
      ?.trim();
    if (text) await request('buddySend', { target: row.id, text });
  };
  const [size, setSize] = createSignal([window.innerWidth, window.innerHeight]);
  /** Recalculate available render sizes after a window resize. */
  const resize = () => setSize([window.innerWidth, window.innerHeight]);
  window.addEventListener('resize', resize);
  onCleanup(() => {
    window.removeEventListener('resize', resize);
  });
  /** Invokes a button command or an edit field's Enter action. */
  async function activate(c: MenuControl) {
    const command = c.fields.command ?? c.fields.altCommand ?? '';
    if (command.startsWith('openOptionsMenu(')) {
      setResolution(prefs().resolution);
      syncFullscreen();
      return false;
    }
    if (command.startsWith('Canvas.pushDialog(FindContactsDlg)')) {
      setFound([]);
      setResult('');
      return false;
    }
    if (hardware(command)) return true;
    const video = /^OptionVideoChange\(\$\w+, 1, ([01])\);$/u.exec(command);
    if (video) {
      setResolution(
        resolutions[
          (resolutions.indexOf(resolution()) + (video[1] === '1' ? 1 : 2)) % 3
        ] ?? 100
      );
      return true;
    }
    if (c.name === 'tickv') {
      setFullscreen(!fullscreen());
      return true;
    }
    if (command === 'OptionsMenuGui.applyGraphics();') {
      if (fullscreen() !== Boolean(document.fullscreenElement)) {
        try {
          if (fullscreen()) await document.documentElement.requestFullscreen();
          else await document.exitFullscreen();
        } catch {
          syncFullscreen();
          options.report(m.menu_error());
          writePreferences({ resolution: resolution() });
          return true;
        }
      }
      writePreferences({ resolution: resolution() });
      options.onGraphicsApplied?.();
      return true;
    }
    if (command.startsWith('OptionAudioChange(')) {
      writePreferences({ muted: !prefs().muted });
      return true;
    }
    const step =
      /^(updateGammaCorrection|OptMiscSetMouse|OptMiscSetPrecision|OptionVolumeChange)\((?:([0-2]), )?([01])\);$/u.exec(
        command
      );
    if (step) {
      const kind =
        step[1] === 'updateGammaCorrection'
          ? 0
          : step[1] === 'OptMiscSetMouse' || step[1] === 'OptMiscSetPrecision'
            ? 2
            : 1;
      const field =
        kind === 0
          ? 'gamma'
          : step[1] === 'OptMiscSetPrecision'
            ? 'precision'
            : kind === 2
              ? 'sensitivity'
              : channels[Number(step[2])];
      if (field)
        writePreferences({
          [field]: options.module.stepOption(
            kind,
            prefs()[field],
            step[3] === '1'
          )
        });
      return true;
    }
    if (command === 'FindContactsDlg.findBuddy();') {
      const searchId = options.field('FindID').trim(),
        searchName = options.field('FindNick').trim();
      if (!searchId && searchName.length < 3) {
        options.report(m.menu_buddy_short());
        return true;
      }
      await request('buddyFind', { searchId, searchName });
      return true;
    }
    if (command === 'FindContactsDlg.addBuddy();') {
      await add();
      return true;
    }
    if (command === 'BuddyList.removeBuddy();') {
      const row = book().contacts.find((entry) => entry.id === contact());
      if (row && window.confirm(m.menu_delete_named({ name: row.nickname })))
        await request('buddyRemove', { target: row.id });
      return true;
    }
    return false;
  }
  /** Sets a volume bar to the percentage clicked on it; the arrows keep stepping through the WASM menu. */
  function setMeter(c: MenuControl, percent: number) {
    const field = volumeBars[c.name];
    if (field) writePreferences({ [field]: percent });
  }
  /** Text and progress meters from live and staged preferences. */
  function text(c: MenuControl) {
    switch (c.name) {
      case 'AudioDriver':
        return prefs().muted ? m.menu_audio_off() : 'Web Audio';
      case 'BitDepth':
        return m.menu_browser_managed();
      case 'DisplayDriver':
        // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
        return currentBackend() === 'webgl2' ? 'WebGL 2' : 'WebGPU';
      case 'gvolume':
        return String(prefs().sim);
      case 'ivolume':
        return String(prefs().music);
      case 'mvolume':
        return String(prefs().master);
      case 'OP_GammaSlider':
        return String(prefs().gamma);
      case 'precision':
        return String(prefs().precision);
      case 'ScreenResolution':
        return size()
          .map((n) =>
            Math.round((n * window.devicePixelRatio * resolution()) / 100)
          )
          .join(' × ');
      case 'smouse':
        return String(prefs().sensitivity);
      default:
        return undefined;
    }
  }
  /** Guard the browser-only hardware selectors and operations which need a selected row. */
  function active(c: MenuControl) {
    const cmd = c.fields.command ?? '';
    if (hardware(cmd)) return false;
    if (c.name === 'tickv') return document.fullscreenEnabled;
    if (c.name === 'BtnAddBuddy')
      return Boolean(
        result() && !book().contacts.some((p) => p.id === result())
      );
    if (cmd === 'BuddyList.removeBuddy();') return Boolean(contact());
    return undefined;
  }
  /** Uses the shared shortcut profile and the backing store of each source list. */
  function content(c: MenuControl): JSX.Element | undefined {
    if (c.name === 'OptRemapList')
      return (
        <div class={menuPart({ part: 'list' })} style={{ height: '276px' }}>
          <HotkeysProvider scope="keyboard-dialog" exclusive>
            <ShortcutEditor />
          </HotkeysProvider>
        </div>
      );
    if (c.name !== 'FoundList' && c.name !== 'BuddyList') return undefined;
    const search = c.name === 'FoundList';
    /** Run a mailbox command from an embedded button. */
    const perform = (op: string, fields: Record<string, string>) => {
      void request(op, fields).catch(() => {
        options.report(m.menu_error());
      });
    };
    return (
      <div
        class={menuPart({ part: 'list' })}
        style={{
          height: search ? '132px' : '269px',
          width: search ? '268px' : '174px'
        }}
      >
        <Show when={!search}>
          <For each={book().requests} keyed={(p) => p.id}>
            {(p) => (
              <div>
                {m.menu_buddy_invitation({ name: p().nickname })}
                <Button
                  onClick={() => {
                    perform('buddyAccept', { target: p().id });
                  }}
                >
                  {m.menu_yes()}
                </Button>
                <Button
                  onClick={() => {
                    perform('buddyDecline', { target: p().id });
                  }}
                >
                  {m.menu_no()}
                </Button>
              </div>
            )}
          </For>
          <For each={book().messages} keyed={(p) => p.id}>
            {(p) => (
              <div>
                {p().nickname} — {p().text}
                <Button
                  onClick={() => {
                    perform('buddyRead', { message: p().id });
                  }}
                >
                  {m.menu_ok()}
                </Button>
              </div>
            )}
          </For>
        </Show>
        <For each={search ? found() : book().contacts} keyed={(p) => p.id}>
          {(p) => (
            <Button
              class={menuPart({ part: 'row' })}
              aria-pressed={
                (search ? result() : contact()) === p().id ? 'true' : 'false'
              }
              onClick={() => {
                if (search) setResult(p().id);
                else setContact(p().id);
              }}
              onDblClick={() => {
                if (search) setResult(p().id);
                void (search ? add() : write(p())).catch(() => {
                  options.report(m.menu_error());
                });
              }}
            >
              {p().nickname} · {p().id}{' '}
              {p().playing
                ? m.menu_buddy_playing()
                : p().online
                  ? m.menu_buddy_online()
                  : m.menu_buddy_offline()}
            </Button>
          )}
        </For>
      </div>
    );
  }
  return {
    activate,
    active,
    /** Read the fullscreen checkbox or selected tab. */
    checked: (c: MenuControl) =>
      c.name === 'tickv'
        ? fullscreen()
        : panels.includes(c.name)
          ? panels.indexOf(c.name) === options.tab()
          : undefined,
    content,
    refreshBuddies,
    setMeter,
    text
  };
}
