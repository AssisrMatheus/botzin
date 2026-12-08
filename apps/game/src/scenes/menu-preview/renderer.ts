import {
  AmbientLight,
  Box3,
  Color,
  DirectionalLight,
  Mesh,
  type Object3D,
  PerspectiveCamera,
  Scene,
  SkinnedMesh,
  Vector3
} from 'three/webgpu';

import { createRenderer } from '../../engine/backends/create-renderer.ts';
import { createKtxLoader } from '../../engine/ktx-textures.ts';
import { readTextureQuality } from '../../engine/player-graphics.ts';
import { createWorldTextures } from '../../engine/textures/world-textures.ts';
import {
  ASSETS_BASE,
  assetsFolderUrl,
  BUILD_RELEASE
} from '../../engine/versions/build-versions.ts';
import { createClipSampler } from '../../render-kit/animation/clip-sampler.ts';
import {
  detailOf,
  disposeShapeResources
} from '../../render-kit/shapes/shape-source.ts';
import { loadPreviewAsset } from './assets.ts';
import { createOrbit } from './orbit.ts';

/** Reads the sequence's converter metadata, which GLTFLoader preserves in userData. */
// spec: docs/research/bot-roster.md#pack-contract
export const isPreviewClip = (clip: { readonly name: string }) => {
  const extras: unknown = Reflect.get(clip, 'userData');
  return (
    clip.name === 'root' &&
    typeof extras === 'object' &&
    extras !== null &&
    'dts' in extras &&
    typeof extras.dts === 'object' &&
    extras.dts !== null &&
    'origin' in extras.dts &&
    extras.dts.origin === 'player_view.dsq'
  );
};

/** Holds only the largest visual mesh per DTS object while retaining ownership of the others for disposal. */
const prepareModel = (model: Object3D) => {
  const largest = new Map<number, number>();
  model.traverse((node) => {
    const detail = detailOf(node);
    if (detail !== undefined)
      largest.set(
        detail.object,
        Math.max(largest.get(detail.object) ?? 0, detail.size)
      );
  });
  model.traverse((node) => {
    if (node instanceof Mesh) {
      const detail = detailOf(node);
      if (detail !== undefined)
        node.visible = detail.size === largest.get(detail.object);
      else if ('role' in node.userData) node.visible = false;
    }
    if (node instanceof SkinnedMesh) node.frustumCulled = false;
  });
};

/** Frees this preview's exclusive glTF and skeleton resources. */
const disposeModel = (model: Object3D) => {
  model.removeFromParent();
  const skeletons = new Set<SkinnedMesh['skeleton']>();
  model.traverse((node) => {
    if (node instanceof SkinnedMesh) skeletons.add(node.skeleton);
  });
  for (const skeleton of skeletons) skeleton.dispose();
  disposeShapeResources(model);
};

// Preview lighting and framing are presentation defaults, pending a visual comparison with the original.
const AMBIENT_INTENSITY = 1.5;
const KEY_INTENSITY = 2;
const FIT_MARGIN = 1.2;
const DEFAULT_FOV = 45; // Stock Torque guiObjectView.cc: GuiObjectView::processCameraQuery.

/** Where the camera orbits: the body's centre and its framing distance. */
type Frame = { readonly center: Vector3; readonly distance: number };

/** Frames the body from its GLB front (+Z) at the size of the current DOM control. */
const frameModel = (
  camera: PerspectiveCamera,
  model: Object3D,
  orbitOffset: Vector3
): Frame | undefined => {
  const bounds = new Box3();
  const meshBounds = new Box3();
  model.updateMatrixWorld(true);
  model.traverseVisible((node) => {
    if (node instanceof Mesh) bounds.union(meshBounds.setFromObject(node));
  });
  if (bounds.isEmpty()) return undefined;

  const center = bounds.getCenter(new Vector3());
  const size = bounds.getSize(new Vector3());
  const halfFov = (camera.fov * Math.PI) / 360;
  const distance =
    (Math.max(size.y, size.x / camera.aspect) * FIT_MARGIN) /
      (2 * Math.tan(halfFov)) +
    size.z / 2;
  const frame = { center, distance };
  placeCamera(camera, frame, orbitOffset);
  camera.updateProjectionMatrix();
  return frame;
};

/** Puts the camera on the orbit sphere around the framed body, looking at its centre. */
const placeCamera = (
  camera: PerspectiveCamera,
  frame: Frame,
  orbitOffset: Vector3
) => {
  camera.position
    .copy(frame.center)
    .addScaledVector(orbitOffset, frame.distance);
  camera.lookAt(frame.center);
};

/** Owns the one WebGPU canvas for the mounted menu view and swaps its privately loaded actors. */
// spec: docs/specs/ui/classic-menu.md#control-layout
export const createPreviewRenderer = async (
  canvas: HTMLCanvasElement,
  fieldOfView: string | undefined,
  onReady: (ready: boolean) => void,
  lifetime: AbortSignal
) => {
  const renderer = await createRenderer(canvas);
  if (renderer instanceof Error) return undefined;
  if (lifetime.aborted) {
    await renderer.dispose();
    return undefined;
  }

  const scene = new Scene();
  scene.background = new Color(0);
  const key = new DirectionalLight(0xffffff, KEY_INTENSITY);
  key.position.set(-1, 2, 3);
  scene.add(new AmbientLight(0xffffff, AMBIENT_INTENSITY), key);

  const requestedFov = Number(fieldOfView);
  const camera = new PerspectiveCamera(
    requestedFov > 0 && requestedFov < 180 ? requestedFov : DEFAULT_FOV
  );
  const elapsed = new Float64Array(1);
  const clientBase = new URL(import.meta.env.BASE_URL, document.baseURI);
  // The preview's own renderer gets its own world loader: KTX2 only, at the player's texture quality, like the match.
  const textures = createWorldTextures({
    ktx: createKtxLoader(renderer).setTranscoderPath(
      new URL('basis/', clientBase).href
    ),
    readQuality: readTextureQuality
  });
  const io = {
    base: assetsFolderUrl(ASSETS_BASE, document.baseURI),
    dev: import.meta.env.DEV,
    fetch: globalThis.fetch.bind(globalThis),
    pickPath: textures.assetUrl,
    pickUrl: textures.url,
    version: BUILD_RELEASE.assets
  };

  let active:
    | undefined
    | {
        model: Object3D;
        pose: NonNullable<ReturnType<typeof createClipSampler>>;
      };
  const orbit = createOrbit();
  const orbitOffset = new Vector3(0, 0, 1);
  let frame: Frame | undefined;
  let start: number | undefined;
  let decodes = 0;
  let disposed = false;

  /** Reads the lifetime across async load boundaries. */
  const isDisposed = () => disposed;

  /** Returns to the DOM portrait and releases the current actor. */
  const clear = () => {
    if (active !== undefined) disposeModel(active.model);
    active = undefined;
    frame = undefined;
    start = undefined;
    orbit.reset();
    orbitOffset.set(0, 0, 1);
    onReady(false);
  };

  /** Stops rendering immediately and lets any in-flight texture transcodes finish. */
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    resize.disconnect();
    window.removeEventListener('resize', sizePreview);
    lifetime.removeEventListener('abort', dispose);
    for (const [type, listener] of dragListeners)
      canvas.removeEventListener(type, listener as EventListener);
    void renderer.setAnimationLoop(null);
    clear();
    if (decodes === 0) textures.dispose();
    void renderer.dispose();
  };

  /** Matches the backing buffer to the transformed menu control in device pixels. */
  const sizePreview = () => {
    const bounds = canvas.getBoundingClientRect();
    const width = Math.max(
      1,
      Math.round(bounds.width * window.devicePixelRatio)
    );
    const height = Math.max(
      1,
      Math.round(bounds.height * window.devicePixelRatio)
    );
    if (canvas.width !== width || canvas.height !== height)
      renderer.setDrawingBufferSize(width, height, 1);
    if (camera.aspect !== width / height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
  };

  const resize = new ResizeObserver(sizePreview);
  resize.observe(canvas);
  window.addEventListener('resize', sizePreview);

  /** Presents the animated actor, revealing the canvas after its first successful draw. */
  const draw = (now: number) => {
    if (active === undefined) return;
    const first = start === undefined;
    start ??= now;
    try {
      elapsed[0] = (now - start) / 1000;
      active.pose.apply(elapsed);
      renderer.render(scene, camera);
      if (first) onReady(true);
    } catch {
      dispose();
    }
  };

  /** Turns the drag into an orbit of the camera around the body. */
  const dragListeners: readonly (readonly [
    string,
    (event: PointerEvent) => void
  ])[] = [
    [
      'pointerdown',
      (event: PointerEvent) => {
        if (event.button !== 0 || active === undefined) return;
        if (orbit.begin(event.pointerId, event.clientX, event.clientY))
          canvas.setPointerCapture(event.pointerId);
      }
    ],
    [
      'pointermove',
      (event: PointerEvent) => {
        if (
          frame !== undefined &&
          orbit.move(event.pointerId, event.clientX, event.clientY)
        ) {
          orbit.offset(orbitOffset);
          placeCamera(camera, frame, orbitOffset);
        }
      }
    ],
    ['pointerup', (event: PointerEvent) => void orbit.end(event.pointerId)],
    ['pointercancel', (event: PointerEvent) => void orbit.end(event.pointerId)],
    [
      'lostpointercapture',
      (event: PointerEvent) => void orbit.end(event.pointerId)
    ]
  ];
  for (const [type, listener] of dragListeners)
    canvas.addEventListener(type, listener as EventListener);

  /** A lost device returns the control to its portrait. */
  renderer.onDeviceLost = dispose;
  lifetime.addEventListener('abort', dispose, { once: true });
  void renderer.setAnimationLoop(draw);

  /** Loads only the requested actor. A superseded decode releases its own resources on return. */
  const show = async (bot: string, signal: AbortSignal) => {
    /** Checks whether this request can still install a model. */
    const stopped = () => signal.aborted || isDisposed();
    if (stopped()) return;
    await textures.prepare();
    if (stopped()) return;
    const asset = await loadPreviewAsset(bot, signal, io);
    if (asset === undefined || stopped()) return;
    decodes += 1;
    let owned: Object3D | undefined;
    try {
      // Refuses a preview whose textures do not decode from KTX2; the control keeps its DOM portrait.
      const gltf = await textures.parseGltf(asset.data, asset.directory);
      owned = gltf.scene;
      if (stopped()) return;
      const clip = gltf.animations.find(isPreviewClip);
      const pose = clip && createClipSampler(owned, clip);
      if (pose === undefined) return;
      prepareModel(owned);
      elapsed[0] = 0;
      pose.apply(elapsed);
      sizePreview();
      orbit.reset();
      orbitOffset.set(0, 0, 1);
      frame = frameModel(camera, owned, orbitOffset);
      if (frame === undefined) return;
      scene.add(owned);
      active = { model: owned, pose };
      owned = undefined;
    } finally {
      if (owned !== undefined) disposeModel(owned);
      decodes -= 1;
      if (isDisposed() && decodes === 0) textures.dispose();
    }
  };

  return { clear, show };
};
