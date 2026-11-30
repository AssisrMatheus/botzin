// The `cpu` lever group (T-521, INV-LEVERS-001 and INV-LEVERS-002): the CPU players' tuning tables of
// `packages/sim/src/cpu/tuning.rs`, one per difficulty, read and written through the simulation's debug exports
// (`botzin_sim_cpu_tuning_len` / `_ptr` / `_set`). `cpu.difficulty` picks the table the other levers edit; the full
// tables are the JSON `read()` returns, so an agent can copy every value back into source. A local match only: the
// simulation refuses a write to a rollback session, so a lever never changes what a networked match reads.
// Pure data plus a binding over a port; the shell's debug gate decides whether it is loaded at all.
// spec: docs/specs/game/cpu-players.md#difficulties
import { defineLevers } from '@botzin/levers/schema';

import type { EngineLevers } from '../engine/engine.ts';

/** The difficulties, in the simulation's order. */
export const CPU_DIFFICULTIES = ['novice', 'advanced', 'pro'] as const;

/** A difficulty the group edits. */
export type CpuDifficultyName = (typeof CPU_DIFFICULTIES)[number];

/** One table as the simulation writes it: the shown values and every other one. */
export type CpuTable = Readonly<Record<string, boolean | number>> & Shown;

/** The three tables. */
export type CpuTables = Readonly<Record<CpuDifficultyName, CpuTable>>;

/** The group: the edited difficulty, then the values of its table that matter most for tuning. Defaults: Advanced. */
export const cpuLevers = defineLevers(
  'cpu',
  {
    aimError: {
      cite: 'tuning.rs `aim_error`: the largest heading and elevation error of a settled shot, radians',
      number: [0.02, 0, 0.2, 0.001]
    },
    difficulty: { options: [...CPU_DIFFICULTIES], value: 'advanced' },
    powerError: {
      cite: 'tuning.rs `power_error`: the largest charge error of a settled shot',
      number: [0.03, 0, 0.2, 0.001]
    },
    rangeError: {
      cite: 'tuning.rs `range_error`: the misjudged distance to a target, a share fixed per target',
      number: [0.04, 0, 0.5, 0.01]
    },
    refine: {
      cite: 'tuning.rs `refine`: refinement traces per candidate (0 reads the reach table only)',
      number: [1, 0, 8, 1]
    },
    sharpness: {
      cite: 'tuning.rs `sharpness`: how sure the utility choice is of the best option',
      number: [2, 1, 8, 1]
    },
    thinkTicks: {
      cite: 'tuning.rs `think_ticks`: thinking at the start of a 15 s turn, ticks',
      number: [35, 1, 200, 1]
    },
    tracesPerTick: {
      cite: 'tuning.rs `traces_per_tick`: the per-tick trace budget',
      number: [6, 1, 64, 1]
    }
  },
  { scope: 'content', source: 'packages/sim/src/cpu/tuning.rs' }
);

/** What the shell supplies: the simulation's read and write of the tables. */
export type CpuTuningPort = {
  /** The tables in force, as the simulation's JSON (`botzin_sim_cpu_tuning_len` / `_ptr`). */
  readonly read: () => string;
  /** Sets the tables (`botzin_sim_cpu_tuning_set`); 0 when set, else the simulation's refusal code. */
  readonly write: (json: string) => number;
};

/** The values the group shows of one table (the rest stay in the JSON). */
type Shown = {
  aimError: number;
  powerError: number;
  rangeError: number;
  refine: number;
  sharpness: number;
  thinkTicks: number;
  tracesPerTick: number;
};

/** The refusal codes of `botzin_sim_cpu_tuning_set` a person can act on. */
const REFUSALS: Readonly<Record<number, string>> = {
  1: 'the tables are not valid JSON',
  2: 'the value is out of its range',
  9: 'there is no session',
  12: 'a networked match cannot be tuned; use a local match'
};

/** A numeric lever's binding over `port` for the difficulty `selected()` names. */
const numberBinding = (
  port: CpuTuningPort,
  selected: () => CpuDifficultyName,
  name: Exclude<keyof Shown, never>
) => ({
  /** Reads the lever from the table in force. */
  read: (): number => (JSON.parse(port.read()) as CpuTables)[selected()][name],
  /** Writes the lever into the selected difficulty's table; throws the simulation's refusal. */
  write: (value: number): void => {
    const tables = JSON.parse(port.read()) as CpuTables;
    const code = port.write(
      JSON.stringify({
        ...tables,
        [selected()]: { ...tables[selected()], [name]: value }
      })
    );

    if (code !== 0) {
      throw new Error(
        `the simulation refused cpu.${name} = ${String(value)} (code ${String(code)}: ${REFUSALS[code] ?? 'unknown'})`
      );
    }
  }
});

/**
 * The bindings of the `cpu` group over `port`: `difficulty` is held here, the numbers are read from and written to the
 * simulation's table of that difficulty.
 * @param port the simulation's read and write of the tables
 * @returns the bindings for `registry.bind(cpuLevers, ...)`
 */
export const cpuLeverBindings = (port: CpuTuningPort) => {
  let difficulty: CpuDifficultyName = 'advanced';
  /** The difficulty the numbers edit. */
  const selected = () => difficulty;

  return {
    aimError: numberBinding(port, selected, 'aimError'),
    difficulty: {
      /** The selected difficulty. */
      read: (): string => difficulty,
      /** Selects the difficulty the numbers edit; throws for a name the simulation does not know. */
      write: (value: string): void => {
        if (!(CPU_DIFFICULTIES as readonly string[]).includes(value)) {
          throw new Error(`unknown difficulty ${value}`);
        }
        difficulty = value as CpuDifficultyName;
      }
    },
    powerError: numberBinding(port, selected, 'powerError'),
    rangeError: numberBinding(port, selected, 'rangeError'),
    refine: numberBinding(port, selected, 'refine'),
    sharpness: numberBinding(port, selected, 'sharpness'),
    thinkTicks: numberBinding(port, selected, 'thinkTicks'),
    tracesPerTick: numberBinding(port, selected, 'tracesPerTick')
  };
};

/**
 * Binds the `cpu` group over `port` on the engine's registry binder (debug builds only: the page gives a scene a binder
 * only then).
 * @param binder the scene's lever binder
 * @param port the simulation's read and write of the tables
 * @returns the unbinder
 */
// spec: docs/specs/game/cpu-players.md#difficulties
export const bindCpuLevers = (binder: EngineLevers, port: CpuTuningPort) =>
  binder.bind(cpuLevers, cpuLeverBindings(port));
