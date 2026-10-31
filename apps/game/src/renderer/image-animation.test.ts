import { describe, expect, test } from 'bun:test';

import {
  armPosition,
  bodySequences,
  imageSequence,
  imageTimeoutMs,
  imageTimeScale,
  lookPositions,
  stepImageThread,
  weaponImageOf,
  weaponVisible
} from './image-animation.ts';

const content = {
  weapons: {
    SingleCannon: {
      image: {
        activateMs: 600,
        fireMs: 200,
        reloadMs: 800,
        startFireMs: 1000
      }
    }
  }
};

describe('image states to sequences (T-065)', () => {
  test('the state sequences of SingleCannonImage (singlecannon.cs:258-295)', () => {
    const played = (
      [
        'preactivate',
        'activate',
        'ready',
        'power',
        'startFire',
        'fire',
        'reload',
        'noAmmo',
        'dryFire'
      ] as const
    ).map((state) => imageSequence('SingleCannon', state));

    expect(played).toEqual([
      undefined,
      'Activate',
      undefined,
      undefined,
      undefined,
      'Fire',
      'Reload',
      'NoAmmo',
      undefined
    ]);
  });

  test('the vulcan guns play Firing from StartFire on (vulcangun.cs:222,235), the G2 cannons only in Fire', () => {
    expect(imageSequence('VulcanGun', 'startFire')).toBe('Firing');
    expect(imageSequence('VulcanGun', 'fire')).toBe('Firing');
    expect(imageSequence('DualCannonG2', 'startFire')).toBeUndefined();
    expect(imageSequence('DualCannonG2', 'fire')).toBe('Firing');
    expect(imageSequence('DecoyProducer', 'fire')).toBeUndefined();
  });

  test('the body threads follow the mounted weapon, not the state (player.cs:1506-1521)', () => {
    expect(bodySequences('SingleCannon')).toEqual({
      arm: 'shotriflelook',
      root: 'shotrifleroot'
    });
    expect(bodySequences('AssaultPistol').root).toBe('shotpistolroot');
    expect(bodySequences('DualCannon').root).toBe('shotbackpackroot');
    expect(bodySequences(null)).toEqual({ arm: 'look', root: 'root' });
    expect(bodySequences('NotAWeapon')).toEqual({ arm: 'look', root: 'root' });
  });

  test('an unknown key is not in the table, whatever it is called', () => {
    expect(weaponImageOf('toString')).toBeUndefined();
    expect(weaponImageOf('SingleCannon')?.itemType).toBe('rifle');
  });

  test('a sequence is scaled to the state timeout (shapeImage.cc:1595)', () => {
    expect(imageTimeoutMs(content, 'SingleCannon', 'activate')).toBe(600);
    expect(imageTimeoutMs(content, 'SingleCannon', 'ready')).toBe(0);
    expect(imageTimeoutMs(content, 'Nope', 'fire')).toBe(0);
    expect(imageTimeScale(1.6, 600)).toBeCloseTo(1.6 / 0.6);
    expect(imageTimeScale(1, 0)).toBe(1);
  });

  test('the arm thread is scrubbed by pitch over the stock range (player.cc:107,1772)', () => {
    expect(armPosition(0)).toBeCloseTo(0.5);
    expect(armPosition(-10)).toBe(0);
    expect(armPosition(10)).toBe(1);
  });

  test('the arm thread follows the pitch on the root action and the look thread rests at 0.5; any other action swaps them (bin:0x4a4180)', () => {
    const pitch = 0.3;
    const follow = armPosition(pitch);

    expect(lookPositions(pitch, true)).toEqual({ arm: follow, look: 0.5 });
    expect(lookPositions(pitch, false)).toEqual({ arm: 0.5, look: follow });
    expect(lookPositions(0, false)).toEqual({ arm: 0.5, look: 0.5 });
  });

  test('a state without a sequence keeps the clip, entering one restarts it', () => {
    const states = [
      'activate',
      'ready',
      'power',
      'startFire',
      'fire',
      'reload',
      'ready'
    ] as const;
    let thread: ReturnType<typeof stepImageThread>['thread'] | undefined;
    const seen = states.map((state) => {
      const step = stepImageThread(thread, 'SingleCannon', state);

      thread = step.thread;

      return [state, step.thread.sequence, step.entered];
    });

    expect(seen).toEqual([
      ['activate', 'Activate', true],
      ['ready', 'Activate', false],
      ['power', 'Activate', false],
      ['startFire', 'Activate', false],
      ['fire', 'Fire', true],
      ['reload', 'Reload', true],
      ['ready', 'Reload', false]
    ]);
    expect(stepImageThread(thread, 'SingleCannon', 'ready').entered).toBe(
      false
    );
  });

  test('T-028: the state that started the sequence scales it, however many states came after', () => {
    const activate = stepImageThread(undefined, 'SingleCannon', 'activate');
    const ready = stepImageThread(activate.thread, 'SingleCannon', 'ready');
    const power = stepImageThread(ready.thread, 'SingleCannon', 'power');

    expect(activate.thread.sequenceState).toBe('activate');
    expect(power.thread.sequenceState).toBe('activate');
    // A thread that never had a sequence has no state to scale it by.
    expect(
      stepImageThread(undefined, 'SingleCannon', 'ready').thread.sequenceState
    ).toBe(null);
    // The next state with a sequence takes over.
    expect(
      stepImageThread(power.thread, 'SingleCannon', 'fire').thread.sequenceState
    ).toBe('fire');
  });

  test('a new weapon drops the old sequence', () => {
    const first = stepImageThread(undefined, 'SingleCannon', 'fire').thread;

    expect(
      stepImageThread(first, 'AssaultRifle', 'ready').thread.sequence
    ).toBe(undefined);
  });

  test('T-106: Moving plays Deactivate (stateSequence["7"], singlecannon.cs:290-291), and only Moving hides the weapon', () => {
    expect(imageSequence('SingleCannon', 'moving')).toBe('Deactivate');
    expect(imageSequence('DecoyProducer', 'moving')).toBe('Deactivate');

    const hidden = (
      [
        'preactivate',
        'activate',
        'ready',
        'power',
        'startFire',
        'fire',
        'reload',
        'noAmmo',
        'dryFire',
        'moving'
      ] as const
    ).filter((state) => !weaponVisible(state));

    expect(hidden).toEqual(['moving']);
    // No image state (nothing mounted yet) is not a reason to hide a weapon that arrives later.
    expect(weaponVisible(null)).toBe(true);
  });
});
