// spec: docs/specs/ui/classic-menu.md#onboarding
import { valueAtLevel } from '@botzin/graphics-presets/settings';
import { render, setupUser } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import {
  attachPlayerGraphics,
  modernExperienceSettings,
  playerVideoSettings
} from '../../engine/player-graphics.ts';
import {
  readPlayerSettings,
  writePlayerSettings
} from '../../engine/player-settings.ts';
import { onboarded } from './onboarding/experience.ts';
import { OnboardingContainer } from './OnboardingContainer.tsx';

/** Mounts the screen over a recording renderer and returns what each choice applied. */
const mount = async () => {
  await setLocale('en', { reload: false });
  const batches: Record<string, unknown>[] = [];
  const done: string[] = [];
  const detach = attachPlayerGraphics({
    /** Uses profile values for reads. */
    get: () => undefined,
    /** A choice never writes one setting at a time. */
    set: () => {
      throw new Error('Unexpected single setting write');
    },
    /** Records the one transaction of a choice. */
    setMany: (values) => batches.push({ ...values })
  });
  batches.length = 0;
  const view = render(() => (
    <OnboardingContainer
      artUrl="bg_credit.png"
      onDone={(choice) => done.push(choice)}
    />
  ));
  return { batches, detach, done, view };
};

test('both experiences are offered with their own thumbnail, and nothing is applied before a choice', async () => {
  const { batches, detach, view } = await mount();
  try {
    const buttons = [
      ...view.container.querySelectorAll('[data-onboarding-choice]')
    ].map((button) => button.getAttribute('data-onboarding-choice'));
    expect(buttons).toEqual(['classic', 'modern']);
    const art = [...view.container.querySelectorAll('img')].map((image) =>
      image.getAttribute('src')
    );
    expect(art[0]).toEndWith('classic.webp');
    expect(art[1]).toEndWith('modern.webp');
    expect(batches).toHaveLength(0);
  } finally {
    detach();
    view.unmount();
  }
});

test('Modern applies the Modern values in one transaction, turns Foot IK on and marks the profile onboarded', async () => {
  writePlayerSettings({
    ...readPlayerSettings(),
    footIk: false,
    positionalAudio: false
  });
  const { batches, detach, done, view } = await mount();
  try {
    const user = setupUser();
    const modern = view.container.querySelector<HTMLElement>(
      '[data-onboarding-choice=modern]'
    );
    if (!modern) throw new Error('The Modern button is missing');
    await user.click(modern);
    expect(batches).toEqual([modernExperienceSettings()]);
    expect(done).toEqual(['modern']);
    expect(readPlayerSettings().footIk).toBe(true);
    expect(readPlayerSettings().positionalAudio).toBe(true);
    expect(onboarded()).toBe(true);
  } finally {
    detach();
    view.unmount();
  }
});

test("Classic applies the same values as the Options screen's Classic settings button", async () => {
  const { batches, detach, done, view } = await mount();
  try {
    const user = setupUser();
    const classic = view.container.querySelector<HTMLElement>(
      '[data-onboarding-choice=classic]'
    );
    if (!classic) throw new Error('The Classic button is missing');
    await user.click(classic);
    expect(batches).toEqual([
      Object.fromEntries(
        playerVideoSettings.map((setting) => [
          setting.id,
          valueAtLevel(setting, 'classic')
        ])
      )
    ]);
    expect(done).toEqual(['classic']);
    expect(readPlayerSettings().footIk).toBe(true);
    expect(readPlayerSettings().positionalAudio).toBe(false);
  } finally {
    detach();
    view.unmount();
  }
});
