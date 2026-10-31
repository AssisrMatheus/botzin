/** Static and log analysis for the DSO compile harness. Pure functions only; no process or file access. */

const IMAGE_BASE = 0x40_0000;
/** Address of `FUN_0043bb40`, the `CodeBlock::compile` serialiser (docs/research/scripts.md). */
export const COMPILE_FUNCTION = 0x43_bb_40;
/** Address of the incremental-link thunk (`jmp 0x43bb40`) that fronts the compile function. */
export const COMPILE_THUNK = 0x40_bc_85;
/** Magic the engine writes first in every DSO (`Con::DSOVersion`, 33 for Botzin). */
export const DSO_VERSION = 33;

export type Section = {
  readonly name: string;
  readonly rawPointer: number;
  readonly rawSize: number;
  readonly virtualAddress: number;
  readonly virtualSize: number;
};

/** Reads the PE section table of a 32-bit image. Returns an Error for anything that is not a PE. */
export const readSections = (image: Uint8Array) => {
  const view = new DataView(image.buffer, image.byteOffset, image.byteLength);

  if (image.length < 0x40 || view.getUint16(0, true) !== 0x5a_4d) {
    return new Error('not an MZ executable');
  }

  const peOffset = view.getUint32(0x3c, true);

  if (view.getUint32(peOffset, true) !== 0x00_00_45_50) {
    return new Error('PE signature missing');
  }

  const count = view.getUint16(peOffset + 6, true);
  const optionalSize = view.getUint16(peOffset + 20, true);
  const table = peOffset + 24 + optionalSize;

  return Array.from({ length: count }, (_, index): Section => {
    const at = table + index * 40;
    const name = new TextDecoder()
      .decode(image.subarray(at, at + 8))
      .replace(/\0+$/, '');

    return {
      name,
      rawPointer: view.getUint32(at + 20, true),
      rawSize: view.getUint32(at + 16, true),
      virtualAddress: IMAGE_BASE + view.getUint32(at + 12, true),
      virtualSize: view.getUint32(at + 8, true)
    };
  });
};

/** Counts non-overlapping occurrences of an ASCII string in the image. */
export const countAscii = (image: Uint8Array, text: string) => {
  const needle = new TextEncoder().encode(text);
  let count = 0;
  let from = 0;

  for (;;) {
    const at = Buffer.from(
      image.buffer,
      image.byteOffset,
      image.byteLength
    ).indexOf(needle, from);

    if (at < 0) {
      return count;
    }

    count += 1;
    from = at + needle.length;
  }
};

/** Lists virtual addresses of `call`/`jmp rel32` instructions (E8/E9) whose target is `target`, in the given section. */
export const findRelativeBranches = (
  image: Uint8Array,
  section: Section,
  target: number
) => {
  const view = new DataView(image.buffer, image.byteOffset, image.byteLength);
  const hits: { readonly address: number; readonly kind: 'call' | 'jmp' }[] =
    [];
  const end =
    section.rawPointer + Math.min(section.rawSize, section.virtualSize) - 5;

  for (let at = section.rawPointer; at <= end; at += 1) {
    const opcode = image[at];

    if (opcode !== 0xe8 && opcode !== 0xe9) {
      continue;
    }

    const address = section.virtualAddress + (at - section.rawPointer);

    if (address + 5 + view.getInt32(at + 1, true) === target) {
      hits.push({ address, kind: opcode === 0xe8 ? 'call' : 'jmp' });
    }
  }

  return hits;
};

/** Lists virtual addresses where a little-endian 32-bit `value` appears anywhere in the raw file (data pointers, `push imm32`). */
export const findAbsoluteReferences = (
  image: Uint8Array,
  sections: readonly Section[],
  value: number
) => {
  const view = new DataView(image.buffer, image.byteOffset, image.byteLength);
  const hits: number[] = [];

  for (const section of sections) {
    const end =
      section.rawPointer + Math.min(section.rawSize, section.virtualSize) - 4;

    for (let at = section.rawPointer; at <= end; at += 1) {
      if (view.getUint32(at, true) === value) {
        hits.push(section.virtualAddress + (at - section.rawPointer));
      }
    }
  }

  return hits;
};

export type StaticFindings = {
  readonly absoluteReferences: readonly number[];
  readonly compilingStrings: number;
  readonly directCompileCalls: readonly number[];
  readonly executingStrings: number;
  readonly loadingCompiledStrings: number;
  readonly thunkBranches: readonly number[];
};

/** Collects the evidence that `exec` has no compile branch and `CodeBlock::compile` has no caller. */
export const staticFindings = (image: Uint8Array): Error | StaticFindings => {
  const sections = readSections(image);

  if (sections instanceof Error) {
    return sections;
  }

  const code = sections.find(
    (section) => section.virtualAddress === 0x40_10_00
  );

  if (!code) {
    return new Error('code section at 0x401000 not found');
  }

  const thunkBranches = findRelativeBranches(image, code, COMPILE_THUNK).map(
    (hit) => hit.address
  );
  const compileBranches = findRelativeBranches(
    image,
    code,
    COMPILE_FUNCTION
  ).map((hit) => hit.address);

  return {
    absoluteReferences: [
      ...findAbsoluteReferences(image, sections, COMPILE_FUNCTION),
      ...findAbsoluteReferences(image, sections, COMPILE_THUNK)
    ],
    compilingStrings: countAscii(image, 'Compiling %s'),
    directCompileCalls: compileBranches.filter(
      (address) => address !== COMPILE_THUNK
    ),
    executingStrings: countAscii(image, 'Executing %s.'),
    loadingCompiledStrings: countAscii(image, 'Loading compiled script %s.'),
    thunkBranches
  };
};

/** True when the findings show no way for the engine to reach the compiler from script. */
export const compilerUnreachable = (findings: StaticFindings) =>
  findings.compilingStrings === 0 &&
  findings.executingStrings > 0 &&
  findings.loadingCompiledStrings > 0 &&
  findings.directCompileCalls.length === 0 &&
  findings.thunkBranches.length === 0 &&
  findings.absoluteReferences.length === 0;

export type LogSummary = {
  readonly booted: boolean;
  readonly compiling: readonly string[];
  readonly executing: readonly string[];
  readonly loadingCompiled: number;
  readonly missing: readonly string[];
};

/** Extracts the exec-related lines of the engine's `console.log`. */
export const summariseLog = (log: string): LogSummary => {
  const lines = log.split(/\r?\n/);
  /** Returns the first capture group of every line matching the pattern. */
  const pick = (pattern: RegExp) =>
    lines.flatMap((line) => pattern.exec(line)?.[1] ?? []);

  return {
    booted: lines.some((line) =>
      line.startsWith('--------- Initializing BB: Server')
    ),
    compiling: pick(/^Compiling (.+)\.\.\.$/),
    executing: pick(/^Executing (.+)\.$/),
    loadingCompiled: lines.filter((line) =>
      line.startsWith('Loading compiled script ')
    ).length,
    missing: pick(/^Missing file: (.+)!$/)
  };
};

/** Reads the version word of a DSO and returns it, or an Error when the file is too short. */
export const dsoVersion = (bytes: Uint8Array) =>
  bytes.length < 4
    ? new Error('DSO shorter than 4 bytes')
    : new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);

export type Verdict = 'FAIL' | 'NO-DSO' | 'PASS';

/** Decides the oracle line from what the runs produced. */
export const decide = (input: {
  readonly dsos: readonly (Uint8Array | undefined)[];
  readonly ran: boolean;
  readonly unreachable: boolean;
}): Verdict => {
  if (!input.ran) {
    return 'FAIL';
  }

  const written = input.dsos.filter((dso) => dso !== undefined);

  if (written.length === 0) {
    return input.unreachable ? 'NO-DSO' : 'FAIL';
  }

  const [first] = written;
  const identical =
    written.length === input.dsos.length &&
    written.every(
      (dso) => Buffer.compare(dso, first ?? new Uint8Array()) === 0
    );

  return identical && dsoVersion(first ?? new Uint8Array()) === DSO_VERSION
    ? 'PASS'
    : 'FAIL';
};
