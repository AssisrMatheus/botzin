// spec: docs/specs/ui/hud.md#anonymous-feedback
// Exercises the player-visible lifecycle across menu and match shell remounts.
import { screen, setupUser } from '@botzin/ui-testing/render';
import { expect, onTestFinished, spyOn, test } from 'bun:test';

import {
  devicePreferences,
  writePreferences
} from '../engine/device-preferences.ts';
import * as capture from './feedback-screenshot.ts';
import { FeedbackButton } from './FeedbackButton.tsx';
import { renderHud } from './match-hud/hud-test-support.tsx';
import { loadCustomHotkeys, shortcutStore } from './shortcuts/bindings.ts';

/** Opens the form as a player and locates its editable fields. */
async function openDraft(user: ReturnType<typeof setupUser>) {
  await user.click(screen.getByRole('button', { name: 'Give feedback' }));
  return {
    subject: screen.getByRole('textbox', { name: /subject/iu }),
    text: screen.getByRole('textbox', {
      name: /message|markdown|feedback|text/iu
    })
  };
}

test('dismiss, remount and failed delivery preserve Markdown until an anonymous submission succeeds', async () => {
  const browser: {
    fetch(...args: Parameters<typeof fetch>): Promise<Response>;
  } = globalThis;
  using request = spyOn(browser, 'fetch')
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ok: true }, { status: 201 }));
  const previous = devicePreferences();
  const customHotkeys = loadCustomHotkeys();
  shortcutStore.setOptions({ customHotkeys: { precision: 'H' } });
  onTestFinished(() => {
    shortcutStore.setOptions({ customHotkeys });
    writePreferences(previous);
  });
  writePreferences({ gamma: 73 });
  const user = setupUser();
  const subject = 'Round timer';
  const text = 'Show **seconds** remaining';
  const first = renderHud(() => <FeedbackButton />);
  const draft = await openDraft(user);
  await user.type(draft.subject, subject);
  await user.type(draft.text, text);
  expect(Object.values(window.localStorage).join(' ')).toContain(text);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(request).not.toHaveBeenCalled();
  first.unmount();

  const second = renderHud(() => <FeedbackButton />);
  const restored = await openDraft(user);
  expect(restored.subject).toHaveValue(subject);
  expect(restored.text).toHaveValue(text);
  await user.click(screen.getByRole('button', { name: /send|submit/iu }));
  expect(screen.queryByRole('dialog')).toBeNull();
  second.unmount();

  renderHud(() => <FeedbackButton />);
  const retry = await openDraft(user);
  expect(retry.subject).toHaveValue(subject);
  expect(retry.text).toHaveValue(text);
  await user.click(screen.getByRole('button', { name: /send|submit/iu }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
  const [url, init] = request.mock.calls[1] ?? [];
  expect(url).toBe('/api/account/feedback');
  expect(init?.method).toBe('POST');
  expect(init?.credentials).toBe('omit');
  const payload: unknown = JSON.parse(
    typeof init?.body === 'string' ? init.body : ''
  );
  expect(payload).toMatchObject({
    settings: {
      device: { gamma: 73 },
      keyboard: { precision: 'H' },
      language: 'en'
    },
    subject,
    text
  });
  expect(payload).toHaveProperty('settings.graphics.cameraFov');
  expect(payload).toHaveProperty('settings.player.footIk');
  expect(payload).toHaveProperty('settings.touch.stick');
  expect(payload).toHaveProperty('settings.gamepad.rumble');
  expect(payload).toMatchObject({ levers: { 'device.gamma': 73 } });
  expect(payload).not.toHaveProperty('settings.levers');
  expect(payload).not.toHaveProperty('screenshot');
  await user.keyboard('{Escape}');
  const empty = await openDraft(user);
  expect(empty.subject).toHaveValue('');
  expect(empty.text).toHaveValue('');
  expect(Object.values(window.localStorage).join(' ')).not.toContain(text);
});

test('an optional screenshot captures after dismissal and delivery preserves subsequent edits', async () => {
  const browser: {
    fetch(...args: Parameters<typeof fetch>): Promise<Response>;
  } = globalThis;
  const receipt = Promise.withResolvers<Response>();
  const screenshot = 'data:image/jpeg;base64,/9j/2Q==';
  using picture = spyOn(capture, 'captureFeedbackScreenshot').mockResolvedValue(
    screenshot
  );
  const started = Promise.withResolvers<RequestInit | undefined>();
  using request = spyOn(browser, 'fetch').mockImplementation((_url, init) => {
    started.resolve(init);
    return receipt.promise;
  });
  const user = setupUser();
  renderHud(() => <FeedbackButton />);
  const form = await openDraft(user);
  await user.type(form.subject, 'HUD');
  await user.type(form.text, 'Inventory');
  const checkbox = screen.getByRole('checkbox', { name: 'Take screenshot' });
  expect(checkbox).not.toBeChecked();
  await user.click(checkbox);
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(picture).toHaveBeenCalledTimes(1);
  const body = (await started.promise)?.body;
  expect(request).toHaveBeenCalledTimes(1);
  expect(JSON.parse(typeof body === 'string' ? body : '')).toMatchObject({
    screenshot
  });
  const next = await openDraft(user);
  await user.type(next.text, ' slots');
  receipt.resolve(Response.json({ ok: true }, { status: 201 }));
  await user.keyboard('{Escape}');
  const reopened = await openDraft(user);
  expect(reopened.text).toHaveValue('Inventory slots');
});
