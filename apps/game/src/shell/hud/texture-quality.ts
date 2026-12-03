import { createSignal, onCleanup } from 'solid-js';

import {
  onTextureQualityChange,
  readTextureQuality
} from '../../engine/player-graphics.ts';

/** The active player's texture quality for mounted DOM artwork. */
// spec: docs/modern-rendering/quality-tiers.md#texture-quality
export const createTextureQuality = () => {
  const [quality, setQuality] = createSignal(readTextureQuality());
  onCleanup(
    onTextureQualityChange(() => {
      setQuality(readTextureQuality());
    })
  );
  return quality;
};
