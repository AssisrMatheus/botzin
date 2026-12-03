// Live comparison of the converted GLB and the proposed texture maps.
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneScene } from 'three/addons/utils/SkeletonUtils.js';
import {
  bumpMap,
  float,
  materialNormal,
  sRGBTransferEOTF,
  texture,
  uv,
  vec4
} from 'three/tsl';
import {
  AmbientLight,
  Box3,
  Color,
  DirectionalLight,
  DoubleSide,
  Group,
  LinearFilter,
  LoadingManager,
  Material,
  MathUtils,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Sphere,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  WebGPURenderer
} from 'three/webgpu';

const defaults = {
  albedo: true,
  normal: 'normal',
  roughness: true,
  height: false,
  light: 'world',
  split: 0.5
};

/** Remember displaced source materials and their embedded textures as well as live ones. */
function ownMaterial(asset, material) {
  asset.resources.add(material);
  for (const value of Object.values(material)) {
    if (value?.isTexture) asset.resources.add(value);
  }
}

/** Release shared GLB assets once, including ImageBitmaps owned by GLTFLoader. */
function release(asset) {
  asset.roots.forEach((scene) =>
    scene.traverse((object) => {
      if (object.geometry) asset.resources.add(object.geometry);
      if (object.skeleton) asset.resources.add(object.skeleton);
      for (const material of [object.material].flat()) {
        if (material) ownMaterial(asset, material);
      }
    })
  );
  const images = new Set();
  for (const resource of asset.resources) {
    if (resource.isTexture && resource.image?.close) images.add(resource.image);
    resource.dispose();
  }
  for (const image of images) image.close();
}

/** Pin one authored visual detail for inspection. A texture used only at a lower detail selects that level. */
function selectReviewDetail(gltf, materials) {
  let highest = -Infinity;
  let matching = -Infinity;
  const nodes = [];
  gltf.scene.traverse((node) => {
    const { role, dtsDetailSize } = node.userData;
    if (typeof role !== 'string' || typeof node.userData.dtsMesh !== 'number')
      return;
    if (role !== 'visual') {
      node.visible = false;
      return;
    }
    if (!Number.isFinite(dtsDetailSize)) return;
    nodes.push(node);
    highest = Math.max(highest, dtsDetailSize);
    if (materials) {
      node.traverse((part) => {
        if (
          part.isMesh &&
          [part.material]
            .flat()
            .some((material) =>
              materials.includes(
                gltf.parser.associations.get(material)?.materials
              )
            )
        ) {
          matching = Math.max(matching, dtsDetailSize);
        }
      });
    }
  });
  const selected = Number.isFinite(matching) ? matching : highest;
  for (const node of nodes)
    node.visible = node.userData.dtsDetailSize === selected;
}

/** Keep the exported root transform below its mission instance matrix. */
function place(parent, root, matrix) {
  const instance = new Group();
  if (matrix) {
    if (matrix.length !== 16 || !matrix.every(Number.isFinite))
      throw new Error('Invalid mission instance matrix.');
    instance.matrix.fromArray(matrix);
    instance.matrixAutoUpdate = false;
  }
  instance.add(root);
  parent.add(instance);
  return instance;
}

/** The explicitly requested flat preview has one UV rectangle facing the camera. */
function makeCard(size, original) {
  if (!original)
    throw new Error('The flat preview requires an original texture.');
  const [width, height] = size ?? [];
  if (!(width > 0 && height > 0 && Number.isFinite(width / height)))
    throw new Error('Invalid flat preview size.');
  return new Mesh(
    new PlaneGeometry(width / height, 1),
    new MeshStandardMaterial({
      map: original,
      side: DoubleSide,
      transparent: true
    })
  );
}

/** Preserve the source slot's sampler, texture coordinates and texture transform. */
function slotTexture(image, reference, resources) {
  const map = image.clone();
  if (reference) {
    map.channel = reference.channel;
    map.wrapS = reference.wrapS;
    map.wrapT = reference.wrapT;
    map.magFilter = reference.magFilter;
    map.minFilter = reference.minFilter;
    map.offset.copy(reference.offset);
    map.repeat.copy(reference.repeat);
    map.center.copy(reference.center);
    map.rotation = reference.rotation;
    map.matrixAutoUpdate = reference.matrixAutoUpdate;
    map.matrix.copy(reference.matrix);
  }
  resources.add(map);
  return map;
}

/** Allocate the candidate once for each distinct loader material, including glTF variants for geometry flags. */
function makeSlot(source, asset, renderer, colorSlot = 'map') {
  const maps = {};
  for (const [name, image] of Object.entries(asset.maps)) {
    if (name === 'original' || name === 'bitmap') continue;
    maps[name] = slotTexture(image, source[colorSlot], asset.resources);
  }
  let lit = source.clone();
  const base = lit;
  asset.resources.add(base);
  if (source.isMeshBasicMaterial) {
    lit = new MeshStandardMaterial();
    Material.prototype.copy.call(lit, source);
    lit.color.copy(source.color);
    lit.map = source.map;
    lit.alphaMap = source.alphaMap;
    asset.resources.add(lit);
  }
  const surface = renderer.library.fromMaterial(lit);
  if (!surface) throw new Error('Unsupported GLB material: ' + source.type);
  asset.resources.add(surface);
  // A height gradient perturbs the selected tangent-space normal, including when both maps are enabled.
  const heightNormal = maps.height
    ? bumpMap(
        texture(maps.height, uv(maps.height.channel)).setUpdateMatrix(true).r,
        float(1),
        materialNormal
      )
    : null;
  return {
    source,
    base,
    surface,
    maps,
    heightNormal,
    colorSlot,
    active: source
  };
}

/** bin:0x598aa0, Interior::renderARB and interior-materials.ts: encoded base × page × 2, saturated. */
function bakedColor(base, page) {
  const texel = base ? texture(base) : vec4(1);
  return vec4(
    sRGBTransferEOTF(texel.rgb.mul(texture(page).rgb).mul(2).saturate()),
    texel.a
  );
}

/** DIF exports row-zero-at-zero atlas coordinates. Group triangles by the page their centroid samples,
 * as in pbr_catalog::page_materials. Only that group acquires the page as a secondary light map. */
function bindPage(mesh, model, asset, renderer) {
  const { atlas, rect } = model.lightmap ?? {};
  if (
    model.uv !== 1 ||
    atlas?.length !== 2 ||
    rect?.length !== 4 ||
    ![...atlas, ...rect].every(Number.isFinite) ||
    !asset.maps.original
  )
    throw new Error(
      'The lightmap preview requires UV1, a page rectangle and its original bitmap.'
    );
  const [aw, ah] = atlas;
  const [x, y, w, h] = rect;
  if (!(w > 0 && h > 0 && x >= 0 && y >= 0 && x + w <= aw && y + h <= ah))
    throw new Error('Invalid lightmap atlas rectangle.');
  const source = mesh.material;
  const geometry = mesh.geometry;
  const coords = geometry.getAttribute('uv1');
  if (!coords || Array.isArray(source))
    throw new Error(
      'Unsupported lightmap primitive: expected TEXCOORD_1 and one base material.'
    );
  const index = geometry.index;
  const count = index?.count ?? coords.count;
  const groups = [];
  let selected = false;
  for (let i = 0; i + 2 < count; i += 3) {
    let cx = 0,
      cy = 0;
    for (let corner = 0; corner < 3; corner++) {
      const vertex = index ? index.getX(i + corner) : i + corner;
      cx += coords.getX(vertex);
      cy += coords.getY(vertex);
    }
    cx *= aw / 3;
    cy *= ah / 3;
    const inside = cx >= x && cx < x + w && cy >= y && cy < y + h;
    const slot = inside ? 1 : 0;
    selected ||= inside;
    if (groups.at(-1)?.materialIndex === slot) groups.at(-1).count += 3;
    else groups.push({ start: i, count: 3, materialIndex: slot });
  }
  if (!selected) return;
  asset.resources.add(geometry);
  mesh.geometry = geometry.clone();
  mesh.geometry.clearGroups();
  for (const group of groups)
    mesh.geometry.addGroup(group.start, group.count, group.materialIndex);
  const original = source.clone();
  const page = slotTexture(asset.maps.original, null, asset.resources);
  page.channel = 1;
  page.repeat.set(aw / w, ah / h);
  page.offset.set(-x / w, -y / h);
  page.colorSpace = NoColorSpace;
  page.minFilter = page.magFilter = LinearFilter;
  page.generateMipmaps = false;
  original.lightMap = page;
  asset.resources.add(original);
  const slot = makeSlot(original, asset, renderer, 'lightMap');
  const rawBase = source.map?.clone();
  if (rawBase) {
    rawBase.colorSpace = NoColorSpace;
    asset.resources.add(rawBase);
  }
  const baked = new MeshBasicNodeMaterial();
  Material.prototype.copy.call(baked, source);
  baked.colorNode = bakedColor(rawBase, page);
  asset.resources.add(baked);
  slot.baked = baked;
  slot.bakedCandidate = baked.clone();
  asset.resources.add(slot.bakedCandidate);
  if (slot.maps.albedo) {
    slot.maps.albedo.colorSpace = NoColorSpace;
    slot.bakedCandidate.colorNode = bakedColor(rawBase, slot.maps.albedo);
  }
  mesh.material = [source, baked];
  asset.slots.set(baked, slot);
  asset.bindings.push({ mesh, before: mesh.material });
}

/** Rebuild the candidate material bindings only when a texture control changes. */
function configure(asset, settings) {
  for (const slot of asset.slots.values()) {
    const { source, base, surface, maps } = slot;
    const albedo = settings.albedo && maps.albedo;
    const normal = maps[settings.normal];
    const roughness = settings.roughness && maps.roughness;
    const height = settings.height && maps.height;
    base[slot.colorSlot] = albedo || source[slot.colorSlot];
    surface[slot.colorSlot] = base[slot.colorSlot];
    surface.normalMap = normal || source.normalMap || null;
    surface.roughnessMap = roughness || source.roughnessMap || null;
    surface.roughness = roughness ? 1 : (source.roughness ?? 1);
    surface.normalNode = height ? slot.heightNormal : null;
    slot.active =
      !slot.unlit && (normal || roughness || height)
        ? surface
        : albedo
          ? base
          : source;
    if (slot.baked) {
      const baked = albedo ? slot.bakedCandidate : slot.baked;
      surface.lightMap = null;
      surface.colorNode = baked.colorNode;
      slot.active = baked;
    }
    base.needsUpdate = true;
    surface.needsUpdate = true;
  }
  for (const binding of asset.bindings) {
    binding.after = Array.isArray(binding.before)
      ? binding.before.map(
          (material) => asset.slots.get(material)?.active ?? material
        )
      : asset.slots.get(binding.before).active;
  }
}

/** Create a demand-rendered, native-resolution wipe using one pose, camera and depth buffer. */
export async function createViewer(container) {
  const renderer = new WebGPURenderer({ antialias: true, alpha: false });
  try {
    await renderer.init();
    if (!renderer.backend.isWebGPUBackend)
      throw new Error('The model comparison requires WebGPU.');
  } catch (error) {
    await renderer.dispose();
    throw error;
  }
  const canvas = renderer.domElement;
  Object.assign(canvas.style, {
    display: 'block',
    width: '100%',
    height: '100%'
  });
  container.append(canvas);
  renderer.autoClear = false;
  renderer.setClearColor(0x25282c);
  const scene = new Scene();
  // script:base/data/missions/world_1.mis Sun (azimuth 240, elevation 25).
  // Scale irradiance by pi to compensate for the Lambert BRDF's 1/pi diffuse term.
  const sun = new DirectionalLight(new Color(0.7, 0.7, 0.6), Math.PI);
  scene.add(sun, new AmbientLight(new Color(0.3, 0.3, 0.25), Math.PI));
  const camera = new PerspectiveCamera(35, 1, 0.01, 1000);
  const controls = new OrbitControls(camera, canvas);
  let asset = null;
  let settings = { ...defaults };
  let disposed = false;
  let generation = 0;
  let frame = 0;

  function draw() {
    const width = Math.max(
      1,
      Math.round(container.clientWidth * window.devicePixelRatio)
    );
    const height = Math.max(
      1,
      Math.round(container.clientHeight * window.devicePixelRatio)
    );
    if (width !== canvas.width || height !== canvas.height) {
      renderer.setSize(width, height, false);
    }
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const split = Math.round(MathUtils.clamp(settings.split, 0, 1) * width);
    renderer.setScissorTest(false);
    renderer.clear();
    if (!asset) return;
    renderer.setScissorTest(true);
    try {
      if (split > 0) {
        renderer.setScissor(0, 0, split, height);
        renderer.render(scene, camera);
      }
      if (split < width) {
        for (const binding of asset.bindings)
          binding.mesh.material = binding.after;
        renderer.setScissor(split, 0, width - split, height);
        renderer.render(scene, camera);
      }
    } finally {
      for (const binding of asset.bindings)
        binding.mesh.material = binding.before;
      renderer.setScissorTest(false);
    }
  }

  function invalidate() {
    if (disposed || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
  }

  function update(next) {
    if (disposed) return;
    const prior = settings;
    settings = { ...prior, ...next };
    // The exporters rotate Torque (east, north, up) to glTF (-east, up, north).
    const horizontal = asset?.inWorld ? -1 : 1;
    const azimuth = MathUtils.degToRad(
      240 + ({ side: 90, back: 180 }[settings.light] ?? 0)
    );
    const elevation = MathUtils.degToRad(settings.light === 'side' ? 12 : 25);
    sun.position.set(
      -horizontal * Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      horizontal * Math.cos(azimuth) * Math.cos(elevation)
    );
    if (
      asset &&
      ['albedo', 'normal', 'roughness', 'height'].some(
        (key) => prior[key] !== settings[key]
      )
    )
      configure(asset, settings);
    invalidate();
  }

  async function load(model, maps, next) {
    if (disposed) throw new Error('The model viewer was disposed.');
    const ticket = ++generation;
    update(next);
    const pending = {
      inWorld:
        Boolean(model.context) ||
        model.kind === 'terrain-layer' ||
        model.kind === 'terrain-detail',
      cameraKey: JSON.stringify([
        model.flat ? [maps.original, model.size] : model.url,
        model.context ?? null
      ]),
      group: new Group(),
      roots: new Set(),
      resources: new Set(),
      maps: {},
      slots: new Map(),
      bindings: []
    };
    const manager = new LoadingManager();
    let missing;
    manager.onError = (url) => {
      missing = url;
    };
    try {
      // Wait for all decoders even on error so every completed resource has an owner.
      const glbs = new Map();
      const gltfLoader = new GLTFLoader(manager);
      const neighbors = model.context?.objects ?? [];
      const urls = new Set(neighbors.map((object) => object.url));
      if (!model.flat) urls.add(model.url);
      const jobs = Array.from(urls, (url) =>
        gltfLoader.loadAsync(url).then(async (gltf) => {
          selectReviewDetail(
            gltf,
            url === model.url ? model.materials : undefined
          );
          glbs.set(url, gltf);
          for (const root of gltf.scenes) pending.roots.add(root);
          if (url === model.url && model.ifl) {
            pending.ifl = await gltf.parser.getDependency(
              'material',
              model.ifl.frameMaterial
            );
            ownMaterial(pending, pending.ifl);
          }
        })
      );
      const loader = new TextureLoader(manager);
      for (const [name, url] of Object.entries(maps)) {
        if (
          !url ||
          (name === 'original' && !model.flat && model.slot !== 'lightMap')
        )
          continue;
        jobs.push(
          loader.loadAsync(url).then((image) => {
            image.flipY = model.flat === true;
            image.colorSpace =
              name === 'albedo' || name === 'original' || name === 'bitmap'
                ? SRGBColorSpace
                : NoColorSpace;
            pending.maps[name] = image;
            pending.resources.add(image);
          })
        );
      }
      const results = await Promise.allSettled(jobs);
      if (ticket !== generation) return;
      if (missing)
        throw new Error('Could not load model comparison resource: ' + missing);
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;
      const target = model.flat
        ? makeCard(model.size, pending.maps.original)
        : glbs.get(model.url).scene;
      pending.roots.add(target);
      const placedTarget = place(
        pending.group,
        target,
        model.context?.targetMatrix
      );
      for (const neighbor of neighbors) {
        const root = cloneScene(glbs.get(neighbor.url).scene);
        pending.roots.add(root);
        place(pending.group, root, neighbor.matrix);
      }
      const parser = glbs.get(model.url)?.parser;
      const indices = new Set(model.materials);
      pending.group.updateMatrixWorld(true);
      target.traverseVisible((mesh) => {
        if (!mesh.isMesh) return;
        const matches = (source) =>
          model.flat || indices.has(parser.associations.get(source)?.materials);
        if (![mesh.material].flat().some(matches)) return;
        if (model.slot === 'lightMap') {
          bindPage(mesh, model, pending, renderer);
          return;
        }
        if (pending.ifl) {
          // Both exporters emit a single material per glTF primitive. Ask GLTFLoader
          // to apply the selected frame's geometry-dependent flags just as on initial load.
          if (Array.isArray(mesh.material))
            throw new Error('Unsupported multi-material IFL primitive.');
          ownMaterial(pending, mesh.material);
          mesh.material = pending.ifl;
          parser.assignFinalMaterial(mesh);
        }
        for (const source of [mesh.material].flat()) {
          if ((pending.ifl || matches(source)) && !pending.slots.has(source)) {
            // Restore the original JPEG where the converted shape embedded a lossy WebP.
            if (pending.maps.bitmap) {
              ownMaterial(pending, source);
              source.map = slotTexture(
                pending.maps.bitmap,
                source.map,
                pending.resources
              );
              source.needsUpdate = true;
            }
            const slot = makeSlot(source, pending, renderer);
            slot.unlit =
              model.kind === 'dts-material' && source.isMeshBasicMaterial;
            pending.slots.set(source, slot);
          }
        }
        pending.bindings.push({ mesh, before: mesh.material });
      });
      if (!pending.bindings.length)
        throw new Error('No requested material slot occurs in this model.');
      const bounds = new Box3()
        .setFromObject(placedTarget, true)
        .getBoundingSphere(new Sphere());
      if (!(bounds.radius > 0 && Number.isFinite(bounds.radius)))
        throw new Error('The model has no finite visible bounds.');
      configure(pending, settings);
      if (asset?.cameraKey !== pending.cameraKey) {
        const aspect =
          Math.max(container.clientWidth, 1) /
          Math.max(container.clientHeight, 1);
        const halfFov = MathUtils.degToRad(camera.fov / 2);
        const fit =
          bounds.radius /
          Math.sin(Math.min(halfFov, Math.atan(Math.tan(halfFov) * aspect)));
        camera.position
          .copy(
            (model.flat ? new Vector3(0, 0, 1) : new Vector3(0.8, 0.45, 1))
              .normalize()
              .multiplyScalar(fit * 1.08)
          )
          .add(bounds.center);
        camera.near = bounds.radius / 1000;
        camera.far = fit * 100;
        controls.target.copy(bounds.center);
        controls.maxDistance = fit * 25;
        controls.update();
      }
      if (asset) {
        scene.remove(asset.group);
        release(asset);
      }
      asset = pending;
      scene.add(pending.group);
      update(settings);
      draw();
    } finally {
      if (asset !== pending) release(pending);
    }
  }

  const observer = new ResizeObserver(invalidate);
  observer.observe(container, { box: 'device-pixel-content-box' });
  controls.addEventListener('change', invalidate);
  window.addEventListener('resize', invalidate);
  update(defaults);

  function dispose() {
    if (disposed) return;
    disposed = true;
    generation++;
    cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener('resize', invalidate);
    controls.dispose();
    if (asset) {
      scene.remove(asset.group);
      release(asset);
      asset = null;
    }
    canvas.remove();
    return renderer.dispose();
  }

  return { load, update, dispose };
}
