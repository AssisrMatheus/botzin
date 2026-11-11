// T-220 positive control: a leak planted on purpose, so the restart check (MVP step 7, `e2e/mvp.ts`) is shown to fail when a
// restart leaks. `?leak` on a debug or dev page makes each match restart add one mesh with its own geometry and material that is
// drawn and never disposed (a uniform buffer, a geometry and a render object), one interval and one window listener that are
// never cleared. Loaded by `match-engine.ts` behind `DEBUG_BUILD`, so a production bundle has none of it (INV-LEVERS-001).
import { BoxGeometry, Mesh, MeshBasicMaterial, type Scene } from 'three';

/** Present only in this module: the production bundle check (`e2e/levers.ts`) finds it in a debug build and never in a production one. */
export const PLANTED_LEAK_MARKER = 'botzin-planted-leak';

/** One restart's leak: the three things the check counts, kept alive by this module's closure only. */
export const plantLeak = (scene: Scene) => {
  const mesh = new Mesh(
    new BoxGeometry(0.01, 0.01, 0.01),
    new MeshBasicMaterial()
  );

  // Drawn each frame wherever the camera looks, so the renderer makes its render object and uniform buffers.
  mesh.frustumCulled = false;
  scene.add(mesh);
  setInterval(() => undefined, 3_600_000);
  window.addEventListener(PLANTED_LEAK_MARKER, () => undefined);
};
