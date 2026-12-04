// The trajectory dots drew point-sampled once the HUD sheets streamed in after first use: the placeholder was nearest-filtered,
// and three bakes `textureLoad` into a shader compiled against such a texture (r187 `WGSLNodeBuilder.isUnfilterable`).
import { expect, test } from 'bun:test';
import { LinearFilter, NearestFilter, Texture } from 'three/webgpu';

import { createHudSampler } from './hud-sampler.ts';

// spec: docs/modern-rendering/quality-tiers.md#texture-quality
test('a deferred sheet compiles against a filterable placeholder and then binds the loaded texture', async () => {
  const loaded = new Texture();
  const sampler = createHudSampler(() => Promise.resolve(loaded));
  const placeholder = sampler.node.value;

  expect(placeholder.magFilter).toBe(LinearFilter);
  expect(placeholder.minFilter).toBe(LinearFilter);

  sampler.use();
  await Promise.resolve();
  await Promise.resolve();

  expect(sampler.node.value).toBe(loaded);
  expect(loaded.magFilter).toBe(LinearFilter);
});

// spec: docs/modern-rendering/quality-tiers.md#texture-quality
test('a sheet given loaded keeps its own filters', () => {
  const sheet = new Texture();
  sheet.magFilter = NearestFilter;
  sheet.minFilter = NearestFilter;
  const sampler = createHudSampler(sheet);

  expect(sampler.node.value.magFilter).toBe(NearestFilter);
  expect(sampler.node.value.minFilter).toBe(NearestFilter);
});
