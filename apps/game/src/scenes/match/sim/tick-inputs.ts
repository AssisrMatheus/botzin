// `ClientInput` of one tick (T-051, ADR 0011). The shell hands these to the module as fixed records
// (`input-block.ts`, ADR 0029); it encodes no MessagePack (INV-STRUCTURE-005).

/** One client's input for one tick, shaped like `ClientInput` of `packages/game-schema`. */
export type ClientInput = {
  readonly axes: readonly [number, number, number];
  readonly clientId: number;
  readonly equipSlot: null | number;
  readonly fire: boolean;
  readonly firstPerson?: boolean;
  readonly freeLook?: boolean;
  readonly jump: boolean;
  readonly pitch: number;
  readonly yaw: number;
};

/** A neutral input with the trigger as given: no movement, no aim change, nothing equipped. */
export const neutralInput = (clientId: number, fire = false) =>
  ({
    axes: [0, 0, 0],
    clientId,
    equipSlot: null,
    fire,
    jump: false,
    pitch: 0,
    yaw: 0
  }) satisfies ClientInput;
