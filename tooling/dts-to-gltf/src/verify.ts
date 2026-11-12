import { inspectFile, listFiles } from '@botzin/asset-headers/inspect';
import { AssetParseError } from '@botzin/asset-headers/reader';
import { NodeIO } from '@gltf-transform/core';
import {
  EXTTextureAVIF,
  EXTTextureWebP,
  KHRMaterialsUnlit
} from '@gltf-transform/extensions';
import { validateBytes } from 'gltf-validator';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';

import { checkFacing } from './facing.ts';
import { shownPath } from './paths.ts';

/** `@botzin/asset-headers` rounds durations to milliseconds, so sums may differ by that much per sequence. */
const DURATION_TOLERANCE = 0.0015;

/** One failed check, written for the next attempt to act on. */
type Failure = {
  readonly check: string;
  readonly detail: string;
  readonly file: string;
};

/** Reads the number of an `extras.dts` field defensively; extras are untrusted JSON. */
const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {};

/** Reports whether `value` is a finite number. */
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * The oracle for T-011: every DTS under `inputRoot` has a `.glb` under `outputRoot` that the Khronos validator
 * accepts with 0 errors, whose node, mesh and sequence-duration figures equal what `@botzin/asset-headers` reads
 * from the source files. With `only` (base names of `.dts` and `.dsq` files), just those files are checked (T-240).
 */
export const verifyConversions = async (
  inputRoot: string,
  outputRoot: string,
  only: readonly string[] = []
) => {
  const wanted = new Set(only.map((name) => name.toLowerCase()));
  /** With `only`, a file is checked when its base name is listed; without it, every file is (T-011, T-240). */
  const listed = (path: string) =>
    wanted.size === 0 || wanted.has(basename(path).toLowerCase());
  const io = new NodeIO().registerExtensions([
    EXTTextureAVIF,
    EXTTextureWebP,
    KHRMaterialsUnlit
  ]);
  const files = listFiles(inputRoot);
  const dtsFiles = files.filter(
    (path) => extname(path).toLowerCase() === '.dts' && listed(path)
  );
  const dsqFiles = files.filter(
    (path) => extname(path).toLowerCase() === '.dsq' && listed(path)
  );
  const failures: Failure[] = [];
  const appliedDsq = new Set<string>();
  const notes: string[] = [];
  let validated = 0;
  let countChecked = 0;
  let sequencesChecked = 0;
  let warnings = 0;
  let eyeNodes = 0;

  for (const dts of dtsFiles) {
    const shown = shownPath(inputRoot, dts);
    const glbPath = join(outputRoot, shown.replace(/\.dts$/i, '.glb'));
    /** Records one failed check for this file. */
    const fail = (check: string, detail: string) =>
      failures.push({ check, detail, file: shown });

    if (!existsSync(glbPath)) {
      fail('exists', `no ${shownPath(outputRoot, glbPath)}`);
      continue;
    }

    const bytes = new Uint8Array(readFileSync(glbPath));
    const validation = await validateBytes(bytes, { maxIssues: 20 });

    validated++;
    warnings += validation.issues.numWarnings;

    if (validation.issues.numErrors > 0) {
      const first = validation.issues.messages.find(
        (message) => message.severity === 0
      );

      fail(
        'validator',
        `${String(validation.issues.numErrors)} errors, first: ${first?.code ?? '?'} at ${first?.pointer ?? '?'}: ${first?.message ?? ''}`
      );
      continue;
    }

    const header = inspectFile(dts).result;

    if (header instanceof AssetParseError) {
      fail(
        'headers',
        `asset-headers cannot read the source: ${header.message}`
      );
      continue;
    }

    const document = await io.readBinary(bytes);
    const root = document.getRoot();
    const nodeCount = root
      .listNodes()
      .filter((node) => isNumber(asRecord(node.getExtras()).dtsNode)).length;
    const botzin = asRecord(asRecord(root.getExtras()).botzin);
    const nullMeshes = asRecord(botzin.dts).nullMeshes;
    const meshCount =
      root.listMeshes().length + (isNumber(nullMeshes) ? nullMeshes : 0);

    if ('nodes' in header.fields) {
      countChecked++;

      if (nodeCount !== header.fields.nodes) {
        fail(
          'nodes',
          `glb has ${String(nodeCount)} DTS nodes, asset-headers prints ${String(header.fields.nodes)}`
        );
      }

      if (meshCount !== header.fields.meshes) {
        fail(
          'meshes',
          `glb has ${String(meshCount)} meshes (incl. null), asset-headers prints ${String(header.fields.meshes)}`
        );
      }
    } else {
      notes.push(
        `${shown}: v${header.version} body not parsed by asset-headers, node and mesh counts not compared`
      );
    }

    const facing = checkFacing(root);

    eyeNodes += facing.eyeNodes;

    for (const problem of facing.failures) {
      fail(problem.check, problem.detail);
    }

    const durations = new Map<string, number[]>();

    for (const animation of root.listAnimations()) {
      const origin = String(
        asRecord(asRecord(animation.getExtras()).dts).origin
      );
      const end = Math.max(
        0,
        ...animation
          .listSamplers()
          .map((sampler) =>
            Math.max(0, ...(sampler.getInput()?.getArray() ?? []))
          )
      );

      durations.set(origin, [...(durations.get(origin) ?? []), end]);
    }

    const own = durations.get('dts') ?? [];

    if ('sequences' in header.fields) {
      sequencesChecked += own.length;

      const expectedCount = Number(header.fields.sequences);
      const expectedSeconds = Number(header.fields.animatedSeconds);
      const sum = own.reduce((total, value) => total + value, 0);

      if (own.length !== expectedCount) {
        fail(
          'sequences',
          `glb has ${String(own.length)} DTS animations, asset-headers prints ${String(expectedCount)}`
        );
      } else if (
        Math.abs(sum - expectedSeconds) >
        DURATION_TOLERANCE * Math.max(expectedCount, 1)
      ) {
        fail(
          'duration',
          `glb DTS animations last ${sum.toFixed(3)} s, asset-headers prints ${String(expectedSeconds)} s`
        );
      }
    }

    for (const [origin, list] of durations) {
      if (origin === 'dts') {
        continue;
      }

      const dsqPath = join(dirname(dts), origin);
      const dsqHeader = inspectFile(dsqPath).result;

      appliedDsq.add(dsqPath);

      if (dsqHeader instanceof AssetParseError) {
        fail('dsq-headers', `${origin}: ${dsqHeader.message}`);
        continue;
      }

      sequencesChecked += list.length;

      const expectedSeconds = Number(dsqHeader.fields.seconds);
      const sum = list.reduce((total, value) => total + value, 0);

      if (list.length !== Number(dsqHeader.fields.sequences)) {
        fail(
          'sequences',
          `${origin}: glb has ${String(list.length)} animations, asset-headers prints ${String(dsqHeader.fields.sequences)}`
        );
      } else if (
        Math.abs(sum - expectedSeconds) >
        DURATION_TOLERANCE * list.length
      ) {
        fail(
          'duration',
          `${origin}: glb ${sum.toFixed(3)} s, asset-headers ${String(expectedSeconds)} s`
        );
      }
    }
  }

  for (const dsq of dsqFiles) {
    if (!appliedDsq.has(dsq)) {
      failures.push({
        check: 'dsq-coverage',
        detail: 'applied to no converted shape',
        file: shownPath(inputRoot, dsq)
      });
    }
  }

  const verdict = failures.length === 0 ? 'PASS' : 'FAIL';
  const summary = `${verdict} ${String(validated)}/${String(dtsFiles.length)} glb validated with 0 errors (${String(warnings)} warnings), node/mesh counts equal for ${String(countChecked)}, ${String(sequencesChecked)} sequence durations equal, dsq applied ${String(appliedDsq.size)}/${String(dsqFiles.length)}, ${String(eyeNodes)} eye nodes face +Z with +Y up in proper rotations, ${String(failures.length)} failures`;

  return { failures, notes, summary };
};
