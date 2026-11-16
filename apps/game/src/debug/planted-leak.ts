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

/** What the planted per-frame allocation stores, so the object escapes and V8 cannot drop it. */
const plantedSink: { value: unknown } = { value: undefined };

/**
 * The allocation gate's positive control (T-333): `?leak=alloc` adds a mesh drawn every frame whose `onBeforeRender` allocates one
 * 16 B object (`{ a }`: map, properties, elements, one field, pointer-compressed) per call, in port code. The gate must FAIL it as
 * RECURRING on both clocks (`e2e/allocation.ts --plant`). Dev and debug builds only (INV-LEVERS-001).
 */
export const plantFrameAllocation = (scene: Scene, href: string) => {
  if (new URL(href).searchParams.get('leak') !== 'alloc') return;

  const mesh = new Mesh(
    new BoxGeometry(0.01, 0.01, 0.01),
    new MeshBasicMaterial()
  );
  let count = 0;

  mesh.frustumCulled = false;
  /** The 16 B allocation, once per draw of the mesh. */
  mesh.onBeforeRender = function plantedFrameAllocation() {
    count += 1;
    plantedSink.value = { a: count };
  };
  scene.add(mesh);
};
