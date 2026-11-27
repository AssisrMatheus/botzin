import { fetchDevText } from '../../../engine/assets/dev-assets.ts';
import {
  type GuiFontMetrics,
  parseGuiFontMetrics
} from '../../../shell/hud/gui-font-metrics.ts';

/** The authored metrics used to place player names relative to their health bars. */
export type GuiFont = { readonly metrics: GuiFontMetrics };

/** Loads the original baseline and nominal font height for the plate layout. */
export const loadGuiFont = async () => {
  const json = await fetchDevText('/gui-font/Arial_14.json');
  if (json instanceof Error) return json;
  const metrics = parseGuiFontMetrics(json);
  return metrics instanceof Error ? metrics : { metrics };
};
