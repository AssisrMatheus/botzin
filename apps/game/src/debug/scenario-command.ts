// The scenario console command (T-164, INV-LEVERS-002): `window.botzin.scenario.apply(...)` sets `?scenario=` and restarts the
// match, so an agent reproduces a situation without clicking. The match's setup is built once per page load and the share URL
// of a relay match carries the query, so the restart is a navigation to the same URL with the new `scenario` parameter; both
// peers that open that URL start from the same scenario. Debug and dev builds only (`Game.tsx` imports this behind the gate).
import {
  isScenarioName,
  parseScenario,
  ScenarioError,
  validateScenario
} from '../scenes/match/sim/scenario.ts';
import { assignLocation } from '../shell/leave-guard.ts';

/** The commands `window.botzin.scenario` offers. */
export type ScenarioCommands = {
  /**
   * Validates a scenario (an object, compact JSON text, or the name of a file under `apps/game/scenarios/`), puts it
   * in `?scenario=` and restarts the match. Returns the URL it opens, or the refusal message (nothing restarts).
   */
  readonly apply: (scenario: unknown) => string;
  /** Drops `?scenario=` and restarts with the ported start. Returns the URL it opens. */
  readonly clear: () => string;
  /** The `?scenario=` value of this page, or null. */
  readonly current: () => null | string;
};

/** Builds the commands over the page's `location`; `go` navigates (a test passes its own). */
export const createScenarioCommands = (
  page: Pick<Location, 'href'>,
  go: (url: string) => void = (url) => {
    // After this call returns, so `agent-browser eval` still gets the URL as its result.
    setTimeout(() => {
      assignLocation(url);
    }, 0);
  }
): ScenarioCommands => {
  /** The page URL with `scenario` replaced (or removed). */
  const withScenario = (value: null | string) => {
    const url = new URL(page.href);

    if (value === null) {
      url.searchParams.delete('scenario');
    } else {
      url.searchParams.set('scenario', value);
    }

    return url.toString();
  };

  /** Validates and restarts; the refusal is the returned message. */
  const apply = (scenario: unknown) => {
    if (typeof scenario === 'string' && isScenarioName(scenario.trim())) {
      // A name is checked when the page loads it: the file lives on the dev server.
      const url = withScenario(scenario.trim());

      go(url);

      return url;
    }

    const checked =
      typeof scenario === 'string'
        ? parseScenario(scenario)
        : (() => {
            try {
              return validateScenario(scenario);
            } catch (error) {
              return error instanceof ScenarioError
                ? error
                : new ScenarioError('document', 'is not a scenario');
            }
          })();

    if (checked instanceof ScenarioError) {
      return checked.message;
    }

    const url = withScenario(JSON.stringify(checked));

    go(url);

    return url;
  };

  /** Restarts without a scenario. */
  const clear = () => {
    const url = withScenario(null);

    go(url);

    return url;
  };

  /** The page's scenario parameter. */
  const current = () => new URL(page.href).searchParams.get('scenario');

  return { apply, clear, current };
};
