// Apply the reviewed versions to manifests and changelogs through Changesets' own writer.
// spec: docs/specs/release/versions.md#workspace-package-versions
import { applyReleasePlan } from '@changesets/apply-release-plan';
import { readConfig } from '@changesets/config';
import { getPackages } from '@manypkg/get-packages';
import { readFile } from 'node:fs/promises';
import process from 'node:process';

const packages = await getPackages(process.cwd());
const { config, errors } = await readConfig(packages.rootDir, packages);
if (errors?.length) throw new Error(errors.join('\n'));
const plan = JSON.parse(await readFile(process.argv[2], 'utf8'));
await applyReleasePlan(plan, packages, config, undefined, import.meta.dirname);
