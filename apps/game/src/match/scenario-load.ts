// Reads `?scenario=` for a dev match page (T-164): compact JSON in the query, or the name of a file under
// `apps/game/scenarios/` that the dev route serves (`astro.config.mjs`, `/__dev/scenarios/<name>.json`). The result is
// recorded for `hotSeatSetup`; a refusal is returned as the error to show, and no match starts.
import {
  chooseScenario,
  isScenarioName,
  parseScenario,
  type Scenario,
  ScenarioError,
  scenarioParam,
  scenarioUrl
} from './scenario.ts';

/** Reads and records the scenario of `raw` (the `scenario` query value); undefined when there is none. */
export const loadScenario = async (
  raw: null | string,
  fetchText: (url: string) => Promise<string> = async (url) => {
    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(`HTTP ${String(response.status)}`);
    }

    return response.text();
  }
): Promise<Error | Scenario | undefined> => {
  const param = scenarioParam(raw);

  chooseScenario(undefined);

  if (param === null) {
    return undefined;
  }

  const name = 'name' in param ? param.name : '';

  if ('name' in param && !isScenarioName(name)) {
    return new ScenarioError(
      name,
      'is neither JSON (it starts with `{`) nor a file name of letters, digits, `-` and `_`'
    );
  }

  const text =
    'json' in param
      ? param.json
      : await fetchText(scenarioUrl(name)).catch(
          (error: unknown) =>
            new ScenarioError(
              name,
              `file not found under apps/game/scenarios (${error instanceof Error ? error.message : String(error)})`
            )
        );

  if (text instanceof Error) {
    return text;
  }

  const scenario = parseScenario(text);

  if (scenario instanceof Error) {
    return scenario;
  }

  chooseScenario(scenario);

  return scenario;
};
