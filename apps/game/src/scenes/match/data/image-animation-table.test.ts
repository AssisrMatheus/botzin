import { describe, expect, test } from 'bun:test';

import {
  armPosition,
  bodySequences,
  imageSequence,
  imageTimeoutMs,
  imageTimeScale,
  lookPositions,
  mountNodeOf,
  newImageThread,
  placeLookThreads,
  placeLookThreadsFrom,
  projectileShapeOf,
  stepImageThread,
  stepImageThreadInto,
  weaponImageOf,
  weaponVisible
} from './image-animation-table.ts';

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

  test('an unknown state or weapon names no sequence, rather than a default', () => {
    expect(
      imageSequence('SingleCannon', 'noSuchState' as never)
    ).toBeUndefined();
    expect(imageSequence('NoSuchWeapon', 'fire')).toBeUndefined();
    expect(imageSequence(null, 'fire')).toBeUndefined();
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

  test('T-329: the arm position clamp is the Math.min/Math.max form bit for bit, and the cell form places the same threads', () => {
    const range = (80 * Math.PI) / 180;
    /** The clamp as it was written before T-329. */
    const reference = (pitch: number) =>
      Math.min(1, Math.max(0, (pitch - -range) / (range - -range)));
    const pitches = [
      -0,
      0,
      -range,
      range,
      -range * 1.01,
      range * 1.01,
      0.123456789,
      -0.987654321,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY
    ];
    const cell = new Float64Array(1);

    for (const pitch of pitches) {
      expect(Object.is(armPosition(pitch), reference(pitch))).toBe(true);

      for (const rootAction of [true, false]) {
        const arm = { cell: new Float64Array(1) };
        const look = { cell: new Float64Array(1) };
        const armCells = { cell: new Float64Array(1) };
        const lookCells = { cell: new Float64Array(1) };

        placeLookThreads(pitch, rootAction, arm, look);
        cell[0] = pitch;
        placeLookThreadsFrom(cell, rootAction, armCells, lookCells);
        expect(Object.is(armCells.cell[0], arm.cell[0])).toBe(true);
        expect(Object.is(lookCells.cell[0], look.cell[0])).toBe(true);
      }
    }
  });

  test('T-329: two alternating records give the threads stepImageThread makes, state after state and across weapons', () => {
    const steps = [
      ['SingleCannon', 'activate'],
      ['SingleCannon', 'ready'],
      ['SingleCannon', 'power'],
      ['SingleCannon', 'startFire'],
      ['SingleCannon', 'fire'],
      ['SingleCannon', 'reload'],
      ['SingleCannon', 'ready'],
      ['AssaultRifle', 'ready'],
      ['AssaultRifle', 'fire'],
      [null, null],
      ['SingleCannon', 'moving'],
      ['SingleCannon', 'noAmmo']
    ] as const;
    const records = [newImageThread(), newImageThread()] as const;
    let made: ReturnType<typeof stepImageThread>['thread'] | undefined;
    let pooled: (typeof records)[number] | undefined;

    for (const [weapon, state] of steps) {
      const step = stepImageThread(made, weapon, state);
      const target = pooled === records[0] ? records[1] : records[0];
      const entered = stepImageThreadInto(pooled, weapon, state, target);

      made = step.thread;
      pooled = target;
      expect([entered, { ...pooled }]).toEqual([step.entered, { ...made }]);
    }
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

describe('placeLookThreads (T-329)', () => {
  test('sets the two threads to what lookPositions returns, for both kinds of action', () => {
    for (const rootAction of [true, false]) {
      for (const pitch of [-2, -1.4, -0.3, 0, 0.7, 1.4, 3]) {
        const arm = { cell: Float64Array.of(9) };
        const look = { cell: Float64Array.of(9) };
        const expected = lookPositions(pitch, rootAction);

        placeLookThreads(pitch, rootAction, arm, look);
        expect(arm.cell[0]).toBe(expected.arm);
        expect(look.cell[0]).toBe(expected.look);
      }
    }
  });

  test('bodySequences gives the same names every call, and the same object for a weapon', () => {
    expect(bodySequences('AssaultRifle')).toBe(bodySequences('AssaultRifle'));
    expect(bodySequences('AssaultRifle')).toEqual({
      arm: 'shotriflelook',
      root: 'shotrifleroot'
    });
    expect(bodySequences(null)).toEqual({ arm: 'look', root: 'root' });
  });

  test('mountNodeOf and projectileShapeOf follow each cannon script datablock', () => {
    expect(mountNodeOf('SingleCannon')).toBe('Mount0');
    expect(mountNodeOf('FlakCannon')).toBe('Mount0');
    expect(mountNodeOf('LightFlakCannon')).toBe('Mount0');
    expect(mountNodeOf('SubFlakCannon')).toBe('Mount0');
    expect(mountNodeOf('LightSubFlakCannon')).toBe('Mount0');
    expect(mountNodeOf('DualCannon')).toBe('Mount1');
    expect(mountNodeOf('DualCannonG2')).toBe('Mount1');
    expect(mountNodeOf('LightDualCannon')).toBe('Mount1');
    expect(mountNodeOf('LightDualCannonG2')).toBe('Mount1');
    expect(mountNodeOf(null)).toBe('Mount0');

    expect(projectileShapeOf('SingleCannon')).toBe(
      'weapons/singlecannon/projectile'
    );
    expect(projectileShapeOf('DualCannon')).toBe(
      'weapons/singlecannon/projectile'
    );
    expect(projectileShapeOf('DualCannonG2')).toBe(
      'weapons/dualcannon_g2/projectile'
    );
    expect(projectileShapeOf('LightDualCannon')).toBe(
      'weapons/lightdualcannon/projectile'
    );
    expect(projectileShapeOf('LightDualCannonG2')).toBe(
      'weapons/dualcannon_g2/projectile'
    );
    expect(projectileShapeOf('FlakCannon')).toBe(
      'weapons/singlecannon/projectile'
    );
    expect(projectileShapeOf('SubFlakCannon')).toBe(
      'weapons/flakcannon_g2/projectile'
    );
    expect(projectileShapeOf('SubFlakCannonSubProjectile')).toBe(
      'weapons/flakcannon_g2/subprojectile'
    );
    expect(projectileShapeOf('LightSubFlakCannonSubProjectile')).toBe(
      'weapons/flakcannon_g2/subprojectile'
    );
    expect(projectileShapeOf('DecoyProducer')).toBeUndefined();
    expect(projectileShapeOf('toString')).toBeUndefined();
    expect(projectileShapeOf(null)).toBeUndefined();

    // Script-verified itemType corrections (GrenadeLauncher/RollingGrenade: rifle; RocketLauncher/NovaGun: backpack).
    expect(weaponImageOf('GrenadeLauncher')?.itemType).toBe('rifle');
    expect(weaponImageOf('RollingGrenade')?.itemType).toBe('rifle');
    expect(weaponImageOf('LightRollingGrenade')?.itemType).toBe('rifle');
    expect(weaponImageOf('RocketLauncher')?.itemType).toBe('backpack');
    expect(weaponImageOf('LightRocketLauncher')?.itemType).toBe('backpack');
    expect(weaponImageOf('NovaGun')?.itemType).toBe('backpack');
  });
});
