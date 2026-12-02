// spec: docs/specs/ui/hud.md#anonymous-feedback
import { MenuNotice } from '@botzin/ui/menu';
import { createSignal, onSettled, Show } from 'solid-js';

import { m } from '../../__generated__/paraglide/messages.js';
import { getLocale } from '../../__generated__/paraglide/runtime.js';
import { menuArtRoot } from './classic-menu/menu-assets.ts';
import { captureFeedbackScreenshot } from './feedback-screenshot.ts';
import { feedbackSettings } from './feedback-settings.ts';
import { HotkeysProvider } from './shortcuts/HotkeysProvider.tsx';

/** Shared across menus, matches and both language routes on this origin. */
const draftKey = 'botzin.feedback.draft';
/** A dialog reopened during delivery rejoins the same request. */
const deliveries = new Set<string>();
let failedDraft: string | undefined;

/** Subject and Markdown source, kept verbatim. */
type Draft = { readonly subject: string; readonly text: string };

/** Opens the anonymous feedback form from either Classic shell surface. */
export function FeedbackButton() {
  const [open, setOpen] = createSignal(false);
  let trigger: HTMLElement | undefined;
  return (
    <>
      <button
        class="feedback-trigger pointer-events-auto whitespace-nowrap font-game-menu-value"
        type="button"
        onClick={(event) => {
          trigger = event.currentTarget;
          setOpen(true);
        }}
      >
        {m.feedback_title()}
      </button>
      <Show when={open()}>
        <FeedbackDialog
          close={() => {
            setOpen(false);
            trigger?.focus();
          }}
        />
      </Show>
    </>
  );
}

/** Delivers a snapshot once and clears it only if it is still the saved draft. */
async function deliver(current: Draft, capture: boolean) {
  const body = JSON.stringify(current);
  if (deliveries.has(body)) return;
  deliveries.add(body);
  try {
    const [screenshot, { levers, settings }] = await Promise.all([
      capture ? captureFeedbackScreenshot() : undefined,
      feedbackSettings()
    ]);
    const payload = JSON.stringify({
      ...current,
      levers,
      screenshot,
      settings
    });
    const response = await fetch('/api/account/feedback', {
      body: payload,
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      keepalive: new Blob([payload]).size <= 60 * 1024,
      method: 'POST'
    });
    if (response.status !== 201) {
      failedDraft = body;
      return;
    }
    if (failedDraft === body) failedDraft = undefined;
    if (window.localStorage.getItem(draftKey) === body)
      window.localStorage.removeItem(draftKey);
  } catch {
    failedDraft = body;
  } finally {
    deliveries.delete(body);
  }
}

/** Native modal in the same Classic frame used for match broadcasts. */
function FeedbackDialog(props: { readonly close: () => void }) {
  let dialog!: HTMLDialogElement;
  let subject!: HTMLInputElement;
  const initial = loadDraft();
  const [draft, setDraft] = createSignal(initial);
  const [includeScreenshot, setIncludeScreenshot] = createSignal(false);
  const [status, setStatus] = createSignal(
    failedDraft === JSON.stringify(initial) ? m.feedback_error() : ''
  );

  onSettled(() => {
    if (document.pointerLockElement) document.exitPointerLock();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    subject.focus();
  });

  /** Releases the native modal before returning focus to its trigger. */
  function dismiss() {
    if (dialog.open && typeof dialog.close === 'function') dialog.close();
    props.close();
  }

  /** Persists synchronously so the latest edit survives immediate dismissal. */
  function edit(next: Draft) {
    setDraft(next);
    setStatus('');
    try {
      window.localStorage.setItem(draftKey, JSON.stringify(next));
    } catch {
      setStatus(m.feedback_storage());
    }
  }

  /** Returns control to the match as soon as the draft is valid. */
  function submit() {
    const current = draft();
    if (!current.subject.trim() || !current.text.trim()) {
      setStatus(m.feedback_required());
      return;
    }
    const capture = includeScreenshot();
    dismiss();
    void deliver(current, capture);
  }

  return (
    <dialog
      ref={dialog}
      aria-label={m.feedback_title()}
      class="feedback-dialog pointer-events-auto fixed inset-0 m-auto h-178 w-400 max-w-none overflow-visible border-0 bg-transparent p-0 backdrop:bg-game-bg-scrim/35"
      style={{ zoom: 'min(1, calc(100vw / 400px), calc(100dvh / 178px))' }}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') event.preventDefault();
      }}
      onKeyUp={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') dismiss();
      }}
    >
      <HotkeysProvider scope="feedback" exclusive>
        <MenuNotice
          artRoot={menuArtRoot(getLocale())}
          role="presentation"
          label={m.feedback_title()}
          closeLabel={m.menu_close()}
          primary={m.menu_send()}
          onAccept={submit}
          onCancel={dismiss}
        >
          <div class="grid w-full gap-2 text-left font-game-body text-[13px] leading-tight">
            <label class="flex items-center gap-4">
              {m.feedback_subject()}
              <input
                ref={subject}
                required
                maxlength={160}
                value={draft().subject}
                class="feedback-field min-w-0 flex-1 select-text"
                onInput={(event) => {
                  edit({ ...draft(), subject: event.currentTarget.value });
                }}
              />
            </label>
            <label>
              {m.feedback_message()}
              <textarea
                required
                maxlength={8000}
                value={draft().text}
                class="feedback-field block h-52 w-full resize-none select-text"
                onInput={(event) => {
                  edit({ ...draft(), text: event.currentTarget.value });
                }}
              />
            </label>
            <label class="flex w-fit cursor-pointer items-center gap-4">
              <input
                type="checkbox"
                checked={includeScreenshot()}
                onChange={(event) =>
                  setIncludeScreenshot(event.currentTarget.checked)
                }
              />
              {m.feedback_screenshot()}
            </label>
            <Show when={status()}>
              <p role="alert">{status()}</p>
            </Show>
          </div>
        </MenuNotice>
        <h2 class="pointer-events-none absolute inset-x-28 top-0 z-20 m-0 grid h-20 place-items-center font-game-heading text-[13px] leading-none font-bold text-game-fg-default">
          {m.feedback_title()}
        </h2>
      </HotkeysProvider>
    </dialog>
  );
}

/** Loads a previously saved draft when the player opens the dialog. */
function loadDraft(): Draft {
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(draftKey) ?? 'null'
    );
    if (
      value &&
      typeof value === 'object' &&
      'subject' in value &&
      typeof value.subject === 'string' &&
      'text' in value &&
      typeof value.text === 'string'
    ) {
      return { subject: value.subject, text: value.text };
    }
  } catch {
    // Storage may be unavailable in private browsing.
  }
  return { subject: '', text: '' };
}
