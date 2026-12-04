// One object compiled against one pass (T-552): the pass's target, MRT, switches and context reach three.js's compile, the
// renderer's own come back at once, and the pass context is on the renderer only while the object's work items run.
import type { PassNode, Renderer } from 'three/webgpu';

import { describe, expect, test } from 'bun:test';
import { Group, Mesh } from 'three/webgpu';

import { compileObjectInPass } from './compile-object.ts';

/** A context node stand-in. */
const node = (name: string) => ({ name }) as unknown as Renderer['contextNode'];

/** A fake renderer whose `compileAsync` records the state it was called with and runs one work item later. */
const fakeRenderer = () => {
  const frameContext = node('frame');
  const calls: Record<string, unknown>[] = [];
  const itemContexts: unknown[] = [];
  const between: unknown[] = [];
  /** The fake's `release`. */
  let release: () => void = () => undefined;
  const renderer = {
    /** The fake's `_beginPreCompile`. */
    _beginPreCompile: () => undefined,
    /** The fake's `_finishPreCompile`. */
    _finishPreCompile: () => undefined,
    /** Records the call's state, then runs one work item for the object's first mesh after `release`. */
    compileAsync(
      this: Renderer & {
        _beginPreCompile(state: unknown): void;
        _finishPreCompile(): void;
      },
      object: Group,
      camera: unknown,
      scene: unknown
    ) {
      calls.push({
        camera,
        context: this.contextNode,
        culled: object.children[0]?.frustumCulled,
        mrt: this.getMRT(),
        opaque: this.opaque,
        scene,
        target: this.getRenderTarget(),
        transparent: this.transparent
      });

      return new Promise<void>((resolve) => {
        /** The fake's `release`. */
        release = () => {
          between.push(this.contextNode);
          this._beginPreCompile({ item: { object: object.children[0] } });
          itemContexts.push(this.contextNode);
          this._finishPreCompile();
          between.push(this.contextNode);
          resolve();
        };
      });
    },
    contextNode: frameContext,
    /** The drawing buffer's size. */
    getDrawingBufferSize: (out: { set(w: number, h: number): void }) => {
      out.set(640, 360);
    },
    /** The fake's `getMRT`. */
    getMRT() {
      return this.mrt;
    },
    /** The fake's `getRenderTarget`. */
    getRenderTarget() {
      return this.target;
    },
    mrt: 'frame-mrt' as unknown,
    opaque: true,
    samples: 4,
    /** The fake's `setMRT`. */
    setMRT(mrt: unknown) {
      this.mrt = mrt;
    },
    /** The fake's `setRenderTarget`. */
    setRenderTarget(target: unknown) {
      this.target = target;
    },
    target: 'canvas' as unknown,
    transparent: true
  };

  return {
    between,
    calls,
    frameContext,
    itemContexts,
    /** The fake's `release`. */
    release: () => {
      release();
    },
    renderer
  };
};

/** A fake pass: its target, MRT, switches and merged context. */
const fakePass = (withContext: boolean) => {
  const passContext = node('pass');
  const sizes: number[][] = [];
  const pass = {
    /** The fake's `_getContextNode`. */
    _getContextNode: () => passContext,
    _mrt: 'pass-mrt',
    camera: 'camera',
    contextNode: withContext ? passContext : null,
    opaque: true,
    options: { samples: 0 },
    renderTarget: { samples: -1 },
    scene: 'scene',
    /** Records the size. */
    setSize: (w: number, h: number) => {
      sizes.push([w, h]);
    },
    transparent: false
  };

  return { pass, passContext, sizes };
};

describe('compileObjectInPass', () => {
  // spec: docs/specs/game/engine/shader-warm-up.md#the-queue
  test('compiles with the pass state, puts the renderer back at once, and holds the pass context only inside work items', async () => {
    const fake = fakeRenderer();
    const { pass, passContext, sizes } = fakePass(true);
    const root = new Group();
    const mesh = new Mesh();

    root.add(mesh);

    const done = compileObjectInPass(
      fake.renderer as unknown as Renderer,
      pass as unknown as PassNode,
      root
    );

    expect(fake.calls).toEqual([
      {
        camera: 'camera',
        context: passContext,
        culled: false,
        mrt: 'pass-mrt',
        opaque: true,
        scene: 'scene',
        target: pass.renderTarget,
        transparent: false
      }
    ]);
    expect(pass.renderTarget.samples).toBe(0);
    expect(sizes).toEqual([[640, 360]]);
    // Back at once, so a frame drawn while the pipelines compile keeps its own state; culling stays off until the end.
    expect(fake.renderer.getRenderTarget()).toBe('canvas');
    expect(fake.renderer.getMRT()).toBe('frame-mrt');
    expect(fake.renderer.contextNode).toBe(fake.frameContext);
    expect(fake.renderer.transparent).toBe(true);
    expect(mesh.frustumCulled).toBe(false);

    fake.release();
    await done;
    expect(fake.itemContexts).toEqual([passContext]);
    expect(fake.between).toEqual([fake.frameContext, fake.frameContext]);
    expect(mesh.frustumCulled).toBe(true);
  });

  test('a pass with no context compiles with the renderer own, and other objects work items are left alone', async () => {
    const fake = fakeRenderer();
    const { pass } = fakePass(false);
    const root = new Group();

    root.add(new Mesh());

    const done = compileObjectInPass(
      fake.renderer as unknown as Renderer,
      pass as unknown as PassNode,
      root
    );

    expect(fake.calls[0]?.context).toBe(fake.frameContext);
    // A work item of an object this compile does not own (another caller's) keeps the renderer's context.
    const other = node('other');

    fake.renderer.contextNode = other;
    (
      fake.renderer as unknown as { _beginPreCompile(state: unknown): void }
    )._beginPreCompile({ item: { object: new Mesh() } });
    expect(fake.renderer.contextNode).toBe(other);
    (
      fake.renderer as unknown as { _finishPreCompile(): void }
    )._finishPreCompile();
    fake.renderer.contextNode = fake.frameContext;
    fake.release();
    await done;
  });
});
