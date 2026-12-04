// spec: docs/specs/ui/pre-match.md#checks
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import type { LobbyGraphicsQuality } from '../types.ts';

import { renderGame } from '../../test-support.tsx';
import { LobbySettingsDrawer } from './LobbySettingsDrawer.tsx';

const SETTINGS = {
  footIk: true,
  graphicsQuality: 'high' as const,
  masterVolume: 80,
  musicVolume: 55,
  positionalAudio: true,
  postProcessing: true,
  sfxVolume: 90,
  shadows: true
};

describe('LobbySettingsDrawer', () => {
  test('fires graphics quality and switch callbacks', async () => {
    const qualities: LobbyGraphicsQuality[] = [];
    const shadows: boolean[] = [];
    const post: boolean[] = [];
    const footIk: boolean[] = [];
    const positional: boolean[] = [];
    const view = renderGame(() => (
      <LobbySettingsDrawer
        onFootIkChange={(v) => footIk.push(v)}
        onGraphicsQualityChange={(q) => qualities.push(q)}
        onPositionalAudioChange={(v) => positional.push(v)}
        onPostProcessingChange={(v) => post.push(v)}
        onShadowsChange={(v) => shadows.push(v)}
        open
        value={SETTINGS}
      />
    ));

    const user = setupUser();
    await user.click(screen.getByRole('button', { name: 'Ultra' }));
    await user.click(screen.getByRole('switch', { name: 'Shadows' }));
    await user.click(screen.getByRole('switch', { name: 'Post-processing' }));
    await user.click(screen.getByRole('switch', { name: 'Foot IK' }));
    await user.click(screen.getByRole('switch', { name: 'Positional audio' }));

    expect(qualities).toEqual(['ultra']);
    expect(shadows).toEqual([false]);
    expect(post).toEqual([false]);
    // T-537: the Foot IK switch shows the value it is given and reports the flip.
    expect(footIk).toEqual([false]);
    // T-554: the Positional audio switch reports the flip.
    expect(positional).toEqual([false]);
    await checkAccessibility(view.container);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('LobbySettingsDrawer.cases.tsx', import.meta.url)
      )
    ).toEqual(['closed']);
  });
});
