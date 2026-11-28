// spec: docs/specs/ui/gamepad.md#in-match-mapping
import { describe, expect, test } from 'bun:test';

import type { PadControls, PadPort } from './pad-port.ts';

import { createPadMatch } from './pad-match.ts';
import { createPadPort } from './pad-port.ts';
import { createPadState, createPadTuning, PAD } from './pad-state.ts';

/** A fake controls object that records every call. */
const createFakePad = () => {
  const calls: string[] = [];
  /** Records one call. */
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push(args.length === 0 ? name : name + '(' + args.join(',') + ')');
    };
  const pad: PadControls = {
    axes: record('axes'),
    cycle: record('cycle'),
    equip: record('equip'),
    fire: record('fire'),
    freeLook: record('freeLook'),
    jump: record('jump'),
    look: record('look'),
    nextBot: record('nextBot'),
    precision: record('precision'),
    reset: record('reset'),
    scope: record('scope'),
    setPlayerList: record('setPlayerList'),
    toggleFirstPerson: record('toggleFirstPerson'),
    togglePlayerList: record('togglePlayerList'),
    toggleTrajectory: record('toggleTrajectory'),
    zoom: record('zoom')
  };
  return { calls, pad };
};

/** A mapping over a fake pad and a fake clock. */
const setup = (options: { ownTurn?: boolean; scope?: boolean } = {}) => {
  const fake = createFakePad();
  const port: PadPort = createPadPort();
  port.set(fake.pad);
  fake.calls.length = 0;
  const host = {
    chats: [] as string[],
    escapes: 0,
    rumbles: [] as number[],
    scope: options.scope ?? true
  };
  const tuning = createPadTuning();
  const mapping = createPadMatch({
    /** Toggles the Escape menu. */
    escape: () => {
      host.escapes += 1;
    },
    /** `openChat`. */
    openChat: (scope) => host.chats.push(scope),
    /** Whether this client's turn is active. */
    ownTurn: () => options.ownTurn ?? true,
    port,
    /** Rumbles the active pad. */
    rumble: (ms) => host.rumbles.push(ms),
    /** Whether the global scope is active. */
    scopeActive: () => host.scope,
    tuning
  });
  const state = createPadState();
  let now = 0;
  return {
    calls: fake.calls,
    /** One control edge in the current poll. */
    edge: (control: number, edge: 'press' | 'release' | 'repeat') => {
      mapping.edge(control, edge, state);
    },
    host,
    mapping,
    state,
    /** Runs one frame `dt` ms after the last. */
    step: (dt: number) => {
      now += dt;
      state.time[0] = now;
      state.time[1] = dt;
      mapping.frame(state);
    },
    tuning
  };
};

/** The `look` calls' dx values. */
const looks = (calls: readonly string[]) =>
  calls
    .filter((call) => call.startsWith('look('))
    .map((call) => call.slice(5, -1).split(',').map(Number));

describe('pad in a match (gamepad design section 7, check 3)', () => {
  test('left stick (0.575, 0) calls axes(0.5, 0); up is forward', () => {
    const pad = setup();
    pad.state.axes[0] = 0.575;
    pad.step(16);
    expect(pad.calls).toEqual(['axes(0.5,0)']);
    pad.state.axes[0] = 0;
    pad.state.axes[1] = -1;
    pad.step(16);
    expect(pad.calls.at(-1)).toBe('axes(0,1)');
  });

  test('left stick (0.1, 0.1) calls axes(0, 0) once, then nothing (dead zone 0.15)', () => {
    const pad = setup();
    pad.state.axes[0] = 0.1;
    pad.state.axes[1] = 0.1;
    for (let index = 0; index < 5; index += 1) pad.step(16);
    expect(pad.calls).toEqual(['axes(0,0)']);
  });

  test('right stick x 0.56 over 16 ms calls look(1.68, 0)', () => {
    const pad = setup();
    pad.state.axes[2] = 0.56;
    pad.step(16);
    const [first] = looks(pad.calls);
    expect(first?.[0]).toBeCloseTo(1.68, 6);
    expect(first?.[1]).toBe(0);
  });

  test('full deflection aims at 420 px/s, 630 px/s at 550 ms and 840 px/s at 800 ms; pitch at 0.6', () => {
    const pad = setup();
    pad.state.axes[2] = 1;
    pad.step(0);
    const speeds: number[] = [];
    let time = 0;
    for (const target of [100, 550, 800]) {
      pad.step(target - 1 - time);
      pad.calls.length = 0;
      pad.step(1);
      time = target;
      speeds.push((looks(pad.calls)[0]?.[0] ?? 0) * 1000);
    }
    expect(speeds[0]).toBeCloseTo(420, 6);
    expect(speeds[1]).toBeCloseTo(630, 6);
    expect(speeds[2]).toBeCloseTo(840, 6);
    const pitch = setup();
    pitch.state.axes[3] = 1;
    pitch.step(10);
    expect(looks(pitch.calls)[0]?.[1]).toBeCloseTo(420 * 0.6 * 0.01, 6);
  });

  test('a stick under the aim dead zone never looks', () => {
    const pad = setup();
    pad.state.axes[2] = 0.12;
    for (let index = 0; index < 5; index += 1) pad.step(16);
    expect(looks(pad.calls)).toEqual([]);
  });

  test('RT press and release hold and release the trigger; the release rumbles on the own turn only', () => {
    const pad = setup();
    pad.edge(PAD.rt, 'press');
    pad.edge(PAD.rt, 'release');
    expect(pad.calls).toEqual(['fire(true)', 'fire(false)']);
    expect(pad.host.rumbles).toEqual([80]);
    const other = setup({ ownTurn: false });
    other.edge(PAD.rt, 'press');
    other.edge(PAD.rt, 'release');
    expect(other.host.rumbles).toEqual([]);
    const off = setup();
    off.tuning.rumble = false;
    off.edge(PAD.rt, 'press');
    off.edge(PAD.rt, 'release');
    expect(off.host.rumbles).toEqual([]);
  });

  test('A, LB, RB, Y, X, View, L3, D-pad up and down call their entry once per press; repeats and releases do not', () => {
    const pad = setup();
    for (const control of [
      PAD.a,
      PAD.lb,
      PAD.rb,
      PAD.y,
      PAD.x,
      PAD.select,
      PAD.l3,
      PAD.up,
      PAD.down
    ]) {
      pad.edge(control, 'press');
      pad.edge(control, 'repeat');
      pad.edge(control, 'release');
    }
    expect(pad.calls).toEqual([
      'jump',
      'cycle(-1)',
      'cycle(1)',
      'toggleFirstPerson',
      'toggleTrajectory',
      'togglePlayerList',
      'nextBot',
      'zoom(1)',
      'zoom(-1)'
    ]);
  });

  test('LT holds free look and B holds precision; Start calls escape once, even out of scope; Home does nothing', () => {
    const pad = setup();
    pad.edge(PAD.lt, 'press');
    pad.edge(PAD.lt, 'release');
    pad.edge(PAD.b, 'press');
    pad.edge(PAD.b, 'release');
    pad.edge(PAD.home, 'press');
    expect(pad.calls).toEqual([
      'freeLook(true)',
      'freeLook(false)',
      'precision(true)',
      'precision(false)'
    ]);
    const out = setup({ scope: false });
    out.edge(PAD.start, 'press');
    out.edge(PAD.start, 'release');
    expect(out.host.escapes).toBe(1);
  });

  // spec: docs/specs/ui/gamepad.md#in-match-mapping
  test('out of scope no button reaches the match, and a button held across the close sends nothing on release', () => {
    const pad = setup({ scope: false });
    for (const control of [PAD.rt, PAD.lt, PAD.a, PAD.y])
      pad.edge(control, 'press');
    pad.host.scope = true;
    // The next poll: only its clock moves.
    pad.state.time[0] = 16;
    for (const control of [PAD.rt, PAD.lt, PAD.a, PAD.y])
      pad.edge(control, 'release');
    expect(pad.calls).toEqual([]);
    expect(pad.host.rumbles).toEqual([]);
  });

  // spec: docs/specs/ui/gamepad.md#in-match-mapping
  test('the scope at the poll first edge decides every press of that poll', () => {
    const pad = setup({ scope: false });
    pad.state.time[0] = 16;
    pad.edge(PAD.a, 'press');
    // The menu acted on A in this poll and closed: LB pressed in the same poll still belongs to the menu.
    pad.host.scope = true;
    pad.edge(PAD.lb, 'press');
    expect(pad.calls).toEqual([]);
    pad.state.time[0] = 32;
    pad.edge(PAD.rb, 'press');
    expect(pad.calls).toEqual(['cycle(1)']);
  });

  test('R3 opens the chat only while the match owns the input', () => {
    const pad = setup();
    pad.edge(PAD.r3, 'press');
    pad.host.scope = false;
    pad.edge(PAD.r3, 'press');
    expect(pad.host.chats).toEqual(['all']);
  });

  test('the D-pad nudges the aim by one pixel, repeating after 400 ms then every 60 ms', () => {
    const pad = setup();
    pad.state.held[PAD.right] = 1;
    // Steps at 10, 20, ... 530 ms: the press at 10, then 410, 470 and 530.
    const times: number[] = [];
    for (let time = 10; time <= 530; time += 10) {
      const before = pad.calls.length;
      pad.step(10);
      if (pad.calls.length > before && pad.calls.at(-1) === 'look(1,0)')
        times.push(time);
    }
    expect(times).toEqual([10, 410, 470, 530]);
  });

  test('out of scope nothing is sent; back in scope the stick is sent again', () => {
    const pad = setup();
    pad.state.axes[0] = 1;
    pad.step(16);
    pad.host.scope = false;
    pad.step(16);
    pad.host.scope = true;
    pad.step(16);
    expect(pad.calls).toEqual(['axes(1,0)', 'axes(1,0)']);
  });
});
