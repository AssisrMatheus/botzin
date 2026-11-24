// spec: docs/specs/ui/classic-menu.md#control-layout
import { createSignal, onSettled } from 'solid-js';

import {
  devicePreferences,
  watchPreferences
} from '../../engine/device-preferences.ts';

/**
 * The display gamma ramp on the browser canvas, leaving alpha and HUD input alone.
 * base/client/optionsMenuGui.cs:updateGammaCorrection; Torque platformVideo.cc:159 and winOGLVideo.cc:1012.
 */
export function DeviceGamma(props: {
  canvas: () => HTMLCanvasElement | undefined;
}) {
  const [gamma, setGamma] = createSignal(devicePreferences().gamma);
  const id = 'botzin-canvas-device-gamma';
  /** Apply the selected ramp to this canvas. */
  const apply = () => {
    const value = devicePreferences().gamma;
    setGamma(value);
    const canvas = props.canvas();
    if (canvas) canvas.style.filter = value === 50 ? '' : `url(#${id})`;
  };
  onSettled(() => {
    apply();
    return watchPreferences(() => {
      apply();
    });
  });
  return (
    <svg
      width="0"
      height="0"
      aria-hidden="true"
      style={{ 'pointer-events': 'none', position: 'absolute' }}
    >
      <defs>
        <filter id={id} color-interpolation-filters="sRGB">
          <feComponentTransfer>
            <feFuncR type="gamma" exponent={1.5 - gamma() / 100} />
            <feFuncG type="gamma" exponent={1.5 - gamma() / 100} />
            <feFuncB type="gamma" exponent={1.5 - gamma() / 100} />
          </feComponentTransfer>
        </filter>
      </defs>
    </svg>
  );
}
