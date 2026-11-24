// spec: docs/specs/networking/classic-directory.md#global-lobby-chat
import type { ChatLine } from '@botzin/transport/classic-room';

import { Button } from '@botzin/ui/button';
import { ChatTranscript } from '@botzin/ui/menu';
import { TextField } from '@botzin/ui/text-field';
import { createSignal, onSettled, Show } from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';

/** Directory operations shared by the main menu and channel browsers. */
type GlobalChatProps = {
  readonly read: () => Promise<readonly ChatLine[]>;
  readonly send: (text: string) => Promise<readonly ChatLine[]>;
};

/** Opens the same global transcript from any lobby channel and releases its polling timer on close. */
export function GlobalChat(props: GlobalChatProps) {
  const [open, setOpen] = createSignal(false);
  return (
    <aside
      class="pointer-events-auto absolute top-42 right-12 z-10"
      data-global-chat=""
    >
      <Button
        aria-expanded={open() ? 'true' : 'false'}
        onClick={() => setOpen(!open())}
      >
        {m.menu_global_chat()}
      </Button>
      <Show when={open()}>
        <Transcript {...props} />
      </Show>
    </aside>
  );
}

/** Reads the rolling public history while the panel is open and preserves an unsent draft after a connection error. */
function Transcript(props: GlobalChatProps) {
  const [lines, setLines] = createSignal<readonly ChatLine[]>([]);
  const [draft, setDraft] = createSignal('');
  const [sending, setSending] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  let revision = 0;
  onSettled(() => {
    let pending = false;
    let active = true;
    /** An in-flight poll cannot replace the acknowledgement of a newer send. */
    const refresh = async () => {
      if (pending || sending() || !navigator.onLine) return;
      pending = true;
      const current = revision;
      try {
        const history = await props.read();
        if (active && current === revision) {
          setLines(history);
          setFailed(false);
        }
      } catch {
        if (active && current === revision) setFailed(true);
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  });
  /** Sends through the global directory independently of room membership. */
  const post = async () => {
    const text = draft().trim();
    if (!text || sending()) return;
    ++revision;
    setSending(true);
    try {
      setLines(await props.send(text));
      setDraft('');
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };
  return (
    <div class="w-280 bg-game-bg-backdrop p-6">
      {/* spec: docs/specs/ui/classic-menu.md#chat-markup */}
      <ChatTranscript lines={lines()} markup />
      <form
        class="flex gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void post();
        }}
      >
        <TextField
          aria-label={m.menu_global_chat()}
          maxlength={240}
          value={draft()}
          disabled={sending()}
          onValueChange={(next) => setDraft(next)}
        />
        <Button type="submit" disabled={sending() || !draft().trim()}>
          {m.menu_send()}
        </Button>
      </form>
      <Show when={failed()}>
        <p role="status">{m.menu_global_chat_error()}</p>
      </Show>
    </div>
  );
}
