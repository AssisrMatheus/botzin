// spec: docs/architecture/tooling.md#hooks-in-other-agent-runtimes
import { registerPiHooks } from '../../.claude/hooks/pi-extension.ts';

/** Connects this runtime's project extension loader to the shared hooks. */
export default function botzin(pi: Parameters<typeof registerPiHooks>[0]) {
  registerPiHooks(pi, 'omp');
}
