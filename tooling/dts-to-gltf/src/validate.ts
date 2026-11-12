import { listFiles } from '@botzin/asset-headers/inspect';
import { validateBytes } from 'gltf-validator';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';

/** The result of validating one `.glb`. */
export type GlbValidation = {
  readonly errors: number;
  readonly file: string;
  readonly first: string;
  readonly warnings: number;
};

/**
 * Runs the Khronos glTF validator over every `.glb` under `root` (any converter's output, for example the Rust
 * `dif-to-gltf`, T-012); the oracle needs 0 errors per file.
 */
export const validateGlbs = async (root: string) => {
  const results: GlbValidation[] = [];

  for (const file of listFiles(root).filter(
    (path) => extname(path).toLowerCase() === '.glb'
  )) {
    const validation = await validateBytes(new Uint8Array(readFileSync(file)), {
      maxIssues: 20
    });
    const first = validation.issues.messages.find(
      (message) => message.severity === 0
    );

    results.push({
      errors: validation.issues.numErrors,
      file,
      first: first
        ? `${first.code} at ${first.pointer ?? '?'}: ${first.message}`
        : '',
      warnings: validation.issues.numWarnings
    });
  }

  return results;
};
