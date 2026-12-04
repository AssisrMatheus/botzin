// One object compiled against one pass of the frame (T-552), as r187 `PassNode.compileAsync` compiles the pass's whole
// scene (`node_modules/three/src/nodes/display/PassNode.js:812-837`): the pass's render target sized like the frame, its
// MRT, its opaque and transparent switches and its merged context node are set on the renderer, then
// `renderer.compileAsync(object, camera, passScene)` builds the object's pipelines with the pass scene's lights and
// environment (`Renderer.js:1019`, `targetScene`). The pipelines then carry the same keys as the frame's own draw of the
// object, so its first draw finds them built. Frustum culling is off for the compile only, so an object out of view (a
// loaded template at the origin) is compiled too.
import type { Object3D, PassNode, Renderer, Scene } from 'three/webgpu';

import { Vector2 } from 'three/webgpu';

/** The pass internals the compile reads; `PassNode` keeps them private in its typings. */
type PassInternals = {
  _getContextNode(renderer: Renderer): Renderer['contextNode'];
  _mrt: ReturnType<Renderer['getMRT']>;
};

/** The renderer's pre-compile hooks (`Renderer.js:1298-1347`), private in its typings. */
type PreCompileHooks = {
  _beginPreCompile(state: { item: null | { object: Object3D } }): void;
  _finishPreCompile(): void;
  _precompilationState: null | { item: null | { object: Object3D } };
};

/** The renderer settings a compile changes and puts back. */
type RendererState = {
  contextNode: Renderer['contextNode'];
  mrt: ReturnType<Renderer['getMRT']>;
  opaque: boolean;
  target: ReturnType<Renderer['getRenderTarget']>;
  transparent: boolean;
};

/**
 * The context node each object being compiled must build with, per renderer. three.js builds an object's nodes in work
 * items after `compileAsync` returned (`Renderer.js:1240-1262`), and between items it yields to the page, which may draw
 * a frame. A work item restores the target and MRT it was queued with, but not the renderer's `contextNode`, which is
 * part of the render object's key (`RenderObject.js:1024-1025`). So for an object in this map the hooks put its pass's
 * context node on the renderer while its item runs, and the previous one back when it stops, and a frame drawn between
 * items keeps its own.
 */
const contexts = new WeakMap<
  Renderer,
  Map<Object3D, Renderer['contextNode']>
>();

/** The object-to-context map of a renderer, wrapping its pre-compile hooks the first time. */
const contextsOf = (renderer: Renderer) => {
  const found = contexts.get(renderer);

  if (found !== undefined) return found;
  const map = new Map<Object3D, Renderer['contextNode']>();
  const hooks = renderer as unknown as PreCompileHooks;
  const begin = hooks._beginPreCompile.bind(renderer);
  const finish = hooks._finishPreCompile.bind(renderer);
  /** The context nodes to put back, one per item hook entered (begin and finish pair up). */
  const previous: (Renderer['contextNode'] | undefined)[] = [];

  /** Puts the compiled object's pass context on the renderer while its work item runs. */
  hooks._beginPreCompile = (state) => {
    const object = state.item?.object;
    const context = object === undefined ? undefined : map.get(object);

    if (context === undefined) {
      previous.push(undefined);
    } else {
      previous.push(renderer.contextNode);
      renderer.contextNode = context;
    }
    begin(state);
  };
  /** Puts the renderer's own context back when a work item stops. */
  hooks._finishPreCompile = () => {
    finish();
    const back = previous.pop();

    if (back !== undefined) renderer.contextNode = back;
  };
  contexts.set(renderer, map);

  return map;
};

const drawingSize = new Vector2();

/**
 * Compiles `object`'s pipelines for `passNode`'s draw of the frame; resolves once they are built. The renderer's target,
 * MRT, context node and opaque/transparent switches are put back as soon as three.js has taken them, and the meshes'
 * culling flags once the compile ends.
 */
// spec: docs/specs/game/engine/shader-warm-up.md#the-queue
export const compileObjectInPass = async (
  renderer: Renderer,
  passNode: PassNode,
  object: Object3D
) => {
  const internals = passNode as unknown as PassInternals;
  const saved: RendererState = {
    contextNode: renderer.contextNode,
    mrt: renderer.getMRT(),
    opaque: renderer.opaque,
    target: renderer.getRenderTarget(),
    transparent: renderer.transparent
  };
  const culled: Object3D[] = [];
  const members: Object3D[] = [];
  const context =
    passNode.contextNode === null
      ? saved.contextNode
      : internals._getContextNode(renderer);
  const map = contextsOf(renderer);

  object.traverse((node) => {
    members.push(node);
    map.set(node, context);
    if (node.frustumCulled) {
      node.frustumCulled = false;
      culled.push(node);
    }
  });

  passNode.renderTarget.samples = passNode.options.samples ?? renderer.samples;
  renderer.getDrawingBufferSize(drawingSize);
  passNode.setSize(drawingSize.width, drawingSize.height);
  renderer.setRenderTarget(passNode.renderTarget);
  renderer.setMRT(internals._mrt);
  renderer.transparent = passNode.transparent;
  renderer.opaque = passNode.opaque;
  renderer.contextNode = context;

  // `compileAsync` takes the target, MRT and render list synchronously, before its first await (`Renderer.js:1025-1029`:
  // the standard drawing pipeline's `prepareAsync` returns nothing), and each work item restores its target and MRT, so
  // the renderer's state goes back as soon as the call returns its promise: a frame drawn while the pipelines compile
  // sees its own settings.
  let compiling: Promise<void>;

  try {
    // r187 compiles any `Object3D` here, the pass scene giving its lights and environment (`Renderer.js:1051-1055`); the
    // typings name a `Scene` for both, and type a pass's scene as an `Object3D`.
    compiling = renderer.compileAsync(
      object,
      passNode.camera,
      passNode.scene as Scene
    );
  } finally {
    renderer.setRenderTarget(saved.target);
    renderer.setMRT(saved.mrt);
    renderer.contextNode = saved.contextNode;
    renderer.opaque = saved.opaque;
    renderer.transparent = saved.transparent;
  }

  try {
    await compiling;
  } finally {
    for (const node of culled) node.frustumCulled = true;
    for (const node of members) map.delete(node);
  }
};
