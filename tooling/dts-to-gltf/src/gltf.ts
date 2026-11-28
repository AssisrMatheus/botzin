import { AssetParseError } from '@botzin/asset-headers/reader';
import {
  type Accessor,
  Document,
  type Material,
  type Node
} from '@gltf-transform/core';
import {
  EXTTextureAVIF,
  EXTTextureWebP,
  KHRMaterialsUnlit
} from '@gltf-transform/extensions';
import { basename } from 'node:path';

import { buildAnimations, type SequenceSource } from './animation.ts';
import { multiplyQuaternions, toYUp, Z_UP_TO_Y_UP } from './axes.ts';
import {
  DIFFUSE_ATTRIBUTE,
  diffuseMask,
  MIN_NORMAL_LENGTH
} from './diffuse-mask.ts';
import { NO_MATERIAL, triangulate } from './mesh.ts';
import { decodeQuat16, type Shape } from './shape.ts';
import {
  createTextureFinder,
  encodeTexture,
  readIfl,
  TEXTURE_FORMATS,
  type TextureFormat
} from './textures.ts';

/** `TSMaterialList` flag bits (stock `ts/tsShape.h`). */
const MATERIAL_FLAGS = {
  additive: 1 << 3,
  iflMaterial: 1 << 27,
  selfIlluminating: 1 << 5,
  subtractive: 1 << 4,
  sWrap: 1 << 0,
  translucent: 1 << 2,
  tWrap: 1 << 1
} as const;

/** glTF sampler wrap modes. */
const WRAP_REPEAT = 10497;
const WRAP_CLAMP_TO_EDGE = 33071;

/** Highest vertex index a 16-bit index accessor can address. */
const MAX_UINT16_INDEX = 0xffff;

/**
 * Stock `TSShapeInstance::MeshObjectInstance::render` (`tsShapeInstance.cc:1868,1885`) skips objects at or below
 * `0.01f` and calls `TSMesh::setFade(visible)` whenever `visible <= 0.99f` (`tsMesh.cc:778-779,1038-1048`).
 */
const MIN_VISIBLE = 0.01;
const OPAQUE_VISIBILITY = 0.99;

/** Joint influences per vertex glTF can carry in one `JOINTS_0` and `WEIGHTS_0` pair. */
const MAX_INFLUENCES = 4;

/** Detail-level names that mark geometry that is not drawn (collision hulls and line-of-sight meshes). */
const roleOf = (detailName: string) => {
  const lower = detailName.toLowerCase();

  return lower.startsWith('collision')
    ? 'collision'
    : lower.startsWith('los')
      ? 'los'
      : 'visual';
};

/** Names of the material flag bits set in `flags`, for the glTF extras. */
const flagNames = (flags: number) =>
  Object.entries(MATERIAL_FLAGS)
    .filter(([, bit]) => (flags & bit) !== 0)
    .map(([name]) => name);

/** What a conversion did, for the CLI summary and the verifier. */
export type ConversionReport = {
  readonly animations: readonly {
    readonly duration: number;
    readonly name: string;
    readonly origin: string;
  }[];
  readonly materials: number;
  readonly meshes: number;
  readonly missingTextures: readonly string[];
  readonly nodes: number;
  readonly nullMeshes: number;
  readonly skippedChannels: number;
  readonly textures: number;
  readonly unweightedVertices: number;
  readonly warnings: readonly string[];
};

/** One external animation file matched to the shape, with its node names resolved to shape node indices. */
export type ExternalSequences = {
  readonly origin: string;
  readonly sequences: readonly SequenceSource[];
};

/** Packs vertex influences into glTF `JOINTS_0` and `WEIGHTS_0` arrays, keeping the heaviest four per vertex. */
const packInfluences = (
  skin: NonNullable<ReturnType<typeof getSkin>>,
  vertexCount: number
) => {
  const perVertex: { bone: number; weight: number }[][] = Array.from(
    { length: vertexCount },
    () => []
  );

  for (let index = 0; index < skin.vertexIndex.length; index++) {
    perVertex[skin.vertexIndex[index] ?? 0]?.push({
      bone: skin.boneIndex[index] ?? 0,
      weight: skin.weight[index] ?? 0
    });
  }

  const joints = new Uint16Array(vertexCount * MAX_INFLUENCES);
  const weights = new Float32Array(vertexCount * MAX_INFLUENCES);
  let unweighted = 0;
  let truncated = 0;

  perVertex.forEach((list, vertex) => {
    const kept = list
      .toSorted((a, b) => b.weight - a.weight)
      .slice(0, MAX_INFLUENCES);
    const total = kept.reduce((sum, entry) => sum + entry.weight, 0);

    truncated += list.length > MAX_INFLUENCES ? 1 : 0;

    if (kept.length === 0 || total <= 0) {
      unweighted++;
      weights[vertex * MAX_INFLUENCES] = 1;

      return;
    }

    kept.forEach((entry, slot) => {
      joints[vertex * MAX_INFLUENCES + slot] = entry.bone;
      weights[vertex * MAX_INFLUENCES + slot] = entry.weight / total;
    });
  });

  return { joints, truncated, unweighted, weights };
};

/**
 * Returns unit-length normals. The exporter left zero or denormal normals on a few vertices (the validator rejects
 * them), so those take the area-weighted normal of the faces that use them, or +Z when no face does.
 */
const repairNormals = (
  positions: Float32Array,
  normals: Float32Array,
  triangleLists: readonly (readonly number[])[],
  vertexCount: number
) => {
  const result = new Float32Array(vertexCount * 3);
  const faceSums = new Float64Array(vertexCount * 3);

  for (const list of triangleLists) {
    for (let corner = 0; corner + 2 < list.length; corner += 3) {
      const [a = 0, b = 0, c = 0] = [
        list[corner],
        list[corner + 1],
        list[corner + 2]
      ];
      /** Reads one coordinate of a vertex. */
      const at = (vertex: number, axis: number) =>
        positions[vertex * 3 + axis] ?? 0;
      const e1 = [0, 1, 2].map((axis) => at(c, axis) - at(a, axis));
      const e2 = [0, 1, 2].map((axis) => at(b, axis) - at(a, axis));
      // Torque triangles are clockwise, so (c - a) x (b - a) points outward.
      const cross = [
        (e1[1] ?? 0) * (e2[2] ?? 0) - (e1[2] ?? 0) * (e2[1] ?? 0),
        (e1[2] ?? 0) * (e2[0] ?? 0) - (e1[0] ?? 0) * (e2[2] ?? 0),
        (e1[0] ?? 0) * (e2[1] ?? 0) - (e1[1] ?? 0) * (e2[0] ?? 0)
      ];

      for (const vertex of [a, b, c]) {
        for (let axis = 0; axis < 3; axis++) {
          faceSums[vertex * 3 + axis] =
            (faceSums[vertex * 3 + axis] ?? 0) + (cross[axis] ?? 0);
        }
      }
    }
  }

  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const stored = [0, 1, 2].map((axis) => normals[vertex * 3 + axis] ?? 0);
    const derived = [0, 1, 2].map((axis) => faceSums[vertex * 3 + axis] ?? 0);
    const useStored = Math.hypot(...stored) >= MIN_NORMAL_LENGTH;
    const source = useStored ? stored : derived;
    const length = Math.hypot(...source);
    const unit =
      length >= MIN_NORMAL_LENGTH
        ? source.map((value) => value / length)
        : [0, 0, 1];

    result.set(unit, vertex * 3);
  }

  return result;
};

/** Narrows a mesh to its skin data. */
const getSkin = (mesh: { readonly skin: unknown }) =>
  mesh.skin as
    | undefined
    | {
        readonly boneIndex: Int32Array;
        readonly initialNormals: Float32Array;
        readonly initialTransforms: Float32Array;
        readonly initialVertices: Float32Array;
        readonly nodeIndex: Int32Array;
        readonly vertexIndex: Int32Array;
        readonly weight: Float32Array;
      };

/**
 * Builds the glTF document for one shape and the external sequence files that apply to it. Skeleton nodes keep
 * their DTS names and carry `extras.dtsNode`; meshes hang off their node (or sit at the scene root when skinned),
 * one glTF node per object and detail level.
 */
export const buildDocument = async (
  shape: Shape,
  external: readonly ExternalSequences[],
  options: {
    readonly directory: string;
    readonly format: TextureFormat;
    readonly source: string;
  }
) => {
  const { tables } = shape;
  const document = new Document();
  const buffer = document.createBuffer();
  const scene = document.createScene(options.source);
  const warnings: string[] = [];
  const missingTextures: string[] = [];
  // The image extension is required: the only image of a material is in the delivery format, with no PNG fallback.
  if (options.format === 'avif') {
    document.createExtension(EXTTextureAVIF).setRequired(true);
  } else {
    document.createExtension(EXTTextureWebP).setRequired(true);
  }

  const unlit = document.createExtension(KHRMaterialsUnlit);

  document.getRoot().setDefaultScene(scene);

  // --- skeleton -------------------------------------------------------------------------------------------
  const nodes: Node[] = tables.nodes.map((entry, index) => {
    const node = document
      .createNode(entry.name || `node${String(index)}`)
      .setExtras({ dtsNode: index });
    const rotation = decodeQuat16(tables.defaultRotations, index);
    const translation = [
      tables.defaultTranslations[index * 3] ?? 0,
      tables.defaultTranslations[index * 3 + 1] ?? 0,
      tables.defaultTranslations[index * 3 + 2] ?? 0
    ] as const;
    const root = entry.parent < 0;

    node.setRotation([
      ...(root ? multiplyQuaternions(Z_UP_TO_Y_UP, rotation) : rotation)
    ]);
    node.setTranslation(root ? [...toYUp(...translation)] : [...translation]);

    return node;
  });

  tables.nodes.forEach((entry, index) => {
    const node = nodes[index];

    if (!node) {
      return;
    }

    const parent = entry.parent >= 0 ? nodes[entry.parent] : undefined;

    (parent ?? scene).addChild(node);
  });

  // --- materials ------------------------------------------------------------------------------------------
  const triangulated = tables.meshes.map((mesh) =>
    mesh ? triangulate(mesh) : undefined
  );
  const objectOfMesh = new Map<number, { local: number; object: number }>();

  tables.objects.forEach((object, objectIndex) => {
    for (let local = 0; local < object.numMeshes; local++) {
      objectOfMesh.set(object.startMeshIndex + local, {
        local,
        object: objectIndex
      });
    }
  });

  /** Finds the subshape an object belongs to. */
  const subShapeOf = (objectIndex: number) =>
    tables.subShapeFirstObject.findIndex(
      (first, shapeIndex) =>
        objectIndex >= first &&
        objectIndex < first + (tables.subShapeNumObjects[shapeIndex] ?? 0)
    );

  // Stock `TSShapeInstance::animateVisibility` (`tsAnimate.cc:619`) seeds each object's visibility from
  // `objectStates[i].vis`, and `MeshObjectInstance::render` (`tsShapeInstance.cc:1842-1905`) fades any object with
  // `0.01 < vis <= 0.99` through `TSMesh::setFade`, which also forces `Translucent` (`tsMesh.cc:778-779,823-824`).
  // When every visual user of a material slot shares one fractional default visibility, bake it into the glTF material;
  // each faded mesh node also carries `extras.dtsVisibility` for shared slots.
  // spec: docs/specs/game/engine/render-kit.md#materials
  const materialVisibility = new Map<number, null | number>();

  triangulated.forEach((groups, meshIndex) => {
    if (!groups) return;
    const owner = objectOfMesh.get(meshIndex);
    const detail = owner
      ? tables.details.find(
          (entry) =>
            entry.subShapeNum === subShapeOf(owner.object) &&
            entry.objectDetailNum === owner.local
        )
      : undefined;
    if (roleOf(detail?.name ?? '') !== 'visual') return;
    const vis = owner ? (tables.objectStates[owner.object]?.vis ?? 1) : 1;
    for (const materialIndex of groups.keys()) {
      if (materialIndex === NO_MATERIAL) continue;
      const existing = materialVisibility.get(materialIndex);
      if (existing === undefined) {
        materialVisibility.set(materialIndex, vis);
      } else if (existing !== null && Math.abs(existing - vis) > 1e-4) {
        materialVisibility.set(materialIndex, null);
      }
    }
  });

  const usedMaterials = new Set(
    triangulated.flatMap((groups) => (groups ? [...groups.keys()] : []))
  );
  const finder = createTextureFinder(options.directory);
  const textureByPath = new Map<
    string,
    ReturnType<Document['createTexture']>
  >();
  const cutoutTextures = new Set<string>();
  const materials = new Map<number, Material>();
  const textureInfo = TEXTURE_FORMATS[options.format];

  /** Writes one material with a base texture, the DTS slot's render flags and any uniform object fade. */
  const writeMaterial = async (
    name: string,
    flags: number,
    file: string | undefined,
    opacity = 1
  ) => {
    const faded = opacity > MIN_VISIBLE && opacity <= OPAQUE_VISIBILITY;
    const material = document
      .createMaterial(name)
      .setBaseColorFactor([1, 1, 1, faded ? opacity : 1])
      .setMetallicFactor(0)
      .setRoughnessFactor(1);
    const translucent =
      flags &
      (MATERIAL_FLAGS.translucent |
        MATERIAL_FLAGS.additive |
        MATERIAL_FLAGS.subtractive);
    const extras: Record<string, unknown> = {
      dtsFlagNames: flagNames(flags),
      dtsFlags: flags
    };

    material.setAlphaMode(translucent || faded ? 'BLEND' : 'OPAQUE');

    if (flags & MATERIAL_FLAGS.selfIlluminating) {
      material.setExtension('KHR_materials_unlit', unlit.createUnlit());
    }

    if (file) {
      let texture = textureByPath.get(file);

      if (!texture) {
        const encoded = await encodeTexture(file, options.format);

        texture = document
          .createTexture(
            flags & MATERIAL_FLAGS.iflMaterial ? basename(file) : name
          )
          .setImage(encoded.bytes)
          .setMimeType(textureInfo.mimeType);
        textureByPath.set(file, texture);
        if (encoded.cutout) cutoutTextures.add(file);
      }

      // Binary coverage (e.g. scene/treeleafes.png) must participate in depth testing against water.
      if (
        translucent === MATERIAL_FLAGS.translucent &&
        !faded &&
        cutoutTextures.has(file)
      ) {
        material.setAlphaMode('MASK');
      }
      material.setBaseColorTexture(texture);
      material
        .getBaseColorTextureInfo()
        ?.setWrapS(
          flags & MATERIAL_FLAGS.sWrap ? WRAP_REPEAT : WRAP_CLAMP_TO_EDGE
        )
        .setWrapT(
          flags & MATERIAL_FLAGS.tWrap ? WRAP_REPEAT : WRAP_CLAMP_TO_EDGE
        );
      extras.texture = basename(file);
    }

    material.setExtras({ dts: extras });

    return { extras, material };
  };

  for (const index of [...usedMaterials].toSorted((a, b) => a - b)) {
    if (index === NO_MATERIAL) continue;

    const name = shape.materials.names[index] ?? `material${String(index)}`;
    const flags = shape.materials.flags[index] ?? 0;
    const uniformVis = materialVisibility.get(index);
    const opacity =
      typeof uniformVis === 'number' &&
      uniformVis > MIN_VISIBLE &&
      uniformVis <= OPAQUE_VISIBILITY
        ? uniformVis
        : 1;

    if (!(flags & MATERIAL_FLAGS.iflMaterial)) {
      const file = finder.find(name);
      if (!file) missingTextures.push(name);
      materials.set(
        index,
        (await writeMaterial(name, flags, file, opacity)).material
      );
      continue;
    }

    // TSShape::readIflMaterials uses the IFL table's file, then remaps only the slot's texture
    // (tsShapeInstance.cc:629-635). Keep each frame's own image and the slot's original flags.
    const iflIndex = tables.iflMaterials.findIndex(
      ({ slot }) => slot === index
    );
    const ifl = tables.iflMaterials[iflIndex]?.name ?? `${name}.ifl`;
    const path = finder.findIfl(ifl);
    const frames = path === undefined ? [] : readIfl(path);
    const first = frames[0];
    const texture = first && finder.find(first.name);
    if (!texture) missingTextures.push(first?.name ?? ifl);
    const { extras, material } = await writeMaterial(
      name,
      flags,
      texture,
      opacity
    );
    materials.set(index, material);
    extras.ifl = ifl;

    // The GLB writes these material definitions consecutively, starting with the drawable frame.
    if (first !== undefined) {
      extras.iflIndex = iflIndex;
      extras.iflOffTimes = frames.map(({ offTime }) => offTime);
    }
    for (const frame of frames.slice(1)) {
      const file = finder.find(frame.name);
      if (!file) missingTextures.push(frame.name);
      await writeMaterial(frame.name, flags, file, opacity);
    }
    material.setExtras({ dts: extras });
  }

  // --- meshes ---------------------------------------------------------------------------------------------
  const accessorCache = new Map<object, Accessor>();
  const skinCache = new Map<object, ReturnType<Document['createSkin']>>();
  let unweightedVertices = 0;

  /** The mask accessor of each source normal array, shared like the others. */
  const diffuseCache = new Map<object, Accessor>();

  /** Creates an accessor once per source typed array, so LODs that share arrays share accessors. */
  const cached = (key: object, create: () => Accessor) => {
    const found = accessorCache.get(key);

    if (found) {
      return found;
    }

    const created = create();

    accessorCache.set(key, created);

    return created;
  };

  /** Creates a float accessor of the given element type. */
  const makeAccessor = (
    type: 'MAT4' | 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4',
    array: Parameters<Accessor['setArray']>[0]
  ) =>
    document.createAccessor().setType(type).setArray(array).setBuffer(buffer);

  const objectNodes: Node[][] = tables.objects.map(() => []);

  tables.meshes.forEach((mesh, meshIndex) => {
    const groups = triangulated[meshIndex];

    if (!mesh || !groups) {
      return;
    }

    const owner = objectOfMesh.get(meshIndex);
    const object = owner ? tables.objects[owner.object] : undefined;
    const detail =
      owner && object
        ? tables.details.find(
            (entry) =>
              entry.subShapeNum === subShapeOf(owner.object) &&
              entry.objectDetailNum === owner.local
          )
        : undefined;
    const skin = getSkin(mesh);
    const vertexCount = skin
      ? skin.initialVertices.length / 3
      : mesh.vertsPerFrame;
    const positions = skin ? skin.initialVertices : mesh.vertices;
    const normals = skin ? skin.initialNormals : mesh.normals;
    const objectName = object?.name ?? '';
    const label = objectName === '' ? `mesh${String(meshIndex)}` : objectName;
    const detailName = detail?.name ?? `detail${String(owner?.local ?? 0)}`;
    const glMesh = document.createMesh(`${label}-${detailName}`).setExtras({
      dtsMesh: meshIndex,
      dtsVertsPerFrame: mesh.vertsPerFrame
    });
    const position = cached(positions, () =>
      makeAccessor(
        'VEC3',
        Float32Array.from(positions.subarray(0, vertexCount * 3))
      ).setName('POSITION')
    );
    const normal = cached(normals, () =>
      makeAccessor(
        'VEC3',
        repairNormals(positions, normals, [...groups.values()], vertexCount)
      )
    );
    const mask = diffuseMask(normals, vertexCount);
    // Meshes that share their arrays with a parent share one mask accessor too.
    const diffuse =
      mask === undefined
        ? undefined
        : (diffuseCache.get(normals) ??
          diffuseCache.set(normals, makeAccessor('SCALAR', mask)).get(normals));
    const texCoord = cached(mesh.texCoords, () => {
      const uv = new Float32Array(vertexCount * 2);

      // No V flip: Torque's bitmaps are top-down and uploaded as-is, so v = 0 is the top row, as in glTF.
      for (let vertex = 0; vertex < vertexCount * 2; vertex++) {
        uv[vertex] = mesh.texCoords[vertex] ?? 0;
      }

      return makeAccessor('VEC2', uv);
    });

    let joints: Accessor | undefined;
    let weights: Accessor | undefined;
    let glSkin: ReturnType<Document['createSkin']> | undefined;

    if (skin) {
      const packed = packInfluences(skin, vertexCount);

      unweightedVertices += packed.unweighted;
      joints = cached(skin.vertexIndex, () =>
        makeAccessor('VEC4', packed.joints)
      );
      weights = cached(skin.weight, () => makeAccessor('VEC4', packed.weights));

      if (packed.truncated > 0) {
        warnings.push(
          `mesh ${String(meshIndex)}: ${String(packed.truncated)} vertices have more than ${String(MAX_INFLUENCES)} influences; lightest dropped`
        );
      }

      glSkin = skinCache.get(skin.nodeIndex);

      if (!glSkin) {
        // glTF stores column-major matrices; Torque's row-major bone transforms are transposed here.
        const inverseBind = new Float32Array(skin.initialTransforms.length);

        for (let bone = 0; bone < skin.nodeIndex.length; bone++) {
          for (let row = 0; row < 4; row++) {
            for (let column = 0; column < 4; column++) {
              inverseBind[bone * 16 + column * 4 + row] =
                skin.initialTransforms[bone * 16 + row * 4 + column] ?? 0;
            }
          }
        }

        glSkin = document
          .createSkin(`${options.source}-skin`)
          .setInverseBindMatrices(makeAccessor('MAT4', inverseBind));

        for (const nodeIndex of skin.nodeIndex) {
          const joint = nodes[nodeIndex];

          if (joint) {
            glSkin.addJoint(joint);
          }
        }

        skinCache.set(skin.nodeIndex, glSkin);
      }
    }

    for (const [materialIndex, list] of [...groups].toSorted(
      ([a], [b]) => a - b
    )) {
      const flipped = new Uint32Array(list.length);

      for (let corner = 0; corner + 2 < list.length; corner += 3) {
        // Torque draws clockwise front faces; glTF wants counter-clockwise, so swap two corners per triangle.
        flipped[corner] = list[corner] ?? 0;
        flipped[corner + 1] = list[corner + 2] ?? 0;
        flipped[corner + 2] = list[corner + 1] ?? 0;
      }

      const largest = flipped.reduce((max, value) => Math.max(max, value), 0);

      if (largest >= vertexCount) {
        warnings.push(
          `mesh ${String(meshIndex)}: index ${String(largest)} is outside ${String(vertexCount)} vertices; primitive dropped`
        );
        continue;
      }

      const indexArray =
        largest <= MAX_UINT16_INDEX ? Uint16Array.from(flipped) : flipped;
      const primitive = document
        .createPrimitive()
        .setAttribute('POSITION', position)
        .setAttribute('NORMAL', normal)
        .setAttribute('TEXCOORD_0', texCoord)
        .setIndices(makeAccessor('SCALAR', indexArray));

      if (diffuse) {
        primitive.setAttribute(DIFFUSE_ATTRIBUTE, diffuse);
      }

      if (joints && weights) {
        primitive
          .setAttribute('JOINTS_0', joints)
          .setAttribute('WEIGHTS_0', weights);
      }

      const material = materials.get(materialIndex);

      if (material) {
        primitive.setMaterial(material);
      }

      glMesh.addPrimitive(primitive);
    }

    if (glMesh.listPrimitives().length === 0) {
      glMesh.dispose();

      return;
    }

    const defaultVis = owner
      ? (tables.objectStates[owner.object]?.vis ?? 1)
      : 1;
    const meshNode = document
      .createNode(`${label}-${detailName}`)
      .setMesh(glMesh)
      .setExtras({
        dtsDetail: detailName,
        dtsDetailSize: detail?.size ?? 0,
        dtsMesh: meshIndex,
        dtsObject: owner?.object ?? -1,
        ...(defaultVis > MIN_VISIBLE && defaultVis <= OPAQUE_VISIBILITY
          ? { dtsVisibility: defaultVis }
          : {}),
        role: roleOf(detailName)
      });
    const parent =
      object && object.nodeIndex >= 0 ? nodes[object.nodeIndex] : undefined;

    if (owner) {
      objectNodes[owner.object]?.push(meshNode);

      // Objects whose default visibility is 0 start hidden, as in the engine; a sequence can show them.
      if ((tables.objectStates[owner.object]?.vis ?? 1) <= 0) {
        meshNode.setScale([0, 0, 0]);
      }
    }

    if (glSkin) {
      // A skinned mesh is placed by its joints, so it sits at the scene root with an identity transform.
      meshNode.setSkin(glSkin);
      scene.addChild(meshNode);
    } else if (parent) {
      parent.addChild(meshNode);
    } else {
      meshNode.setRotation([...Z_UP_TO_Y_UP]);
      scene.addChild(meshNode);
    }
  });

  // --- animations -----------------------------------------------------------------------------------------
  const own: ExternalSequences = {
    origin: 'dts',
    sequences: shape.sequences.map((record) => ({
      alignedScales: tables.alignedScales,
      groundRotations: tables.groundRotations,
      groundTranslations: tables.groundTranslations,
      name: record.name,
      /** A shape's own sequences already use shape node numbers. */
      nodeIndexOf: (index: number) => index,
      nodeRotations: tables.nodeRotations,
      nodeTranslations: tables.nodeTranslations,
      objectVisibility: tables.objectStates.map((state) => state.vis),
      record,
      triggerWords: tables.triggerWords,
      uniformScales: tables.uniformScales
    }))
  };
  const animationReport = buildAnimations(
    document,
    buffer,
    nodes,
    tables.nodes.map((entry) => entry.parent < 0),
    [own, ...external],
    {
      nodes: objectNodes,
      visibility: tables.objectStates.map((state) => state.vis)
    }
  );

  const nullMeshes = tables.meshes.filter((mesh) => mesh === null).length;

  document.getRoot().setExtras({
    botzin: {
      converter: '@botzin/dts-to-gltf',
      dts: {
        details: tables.details,
        exporterVersion: shape.exporterVersion,
        meshes: tables.meshes.length,
        nodes: tables.nodeCount,
        nullMeshes,
        objects: tables.objects.length,
        source: options.source,
        version: shape.version
      },
      note: 'Torque (+X right, +Y forward, +Z up) is rotated to glTF (+Y up, faces +Z) at the root nodes: (x, y, z) -> (-x, z, y). Skinned meshes sit at the scene root.'
    }
  });

  if (
    tables.meshes.length - nullMeshes !==
    document.getRoot().listMeshes().length
  ) {
    warnings.push('some non-null DTS meshes produced no triangles');
  }

  return {
    document,
    report: {
      animations: animationReport.animations,
      materials: materials.size,
      meshes: document.getRoot().listMeshes().length,
      missingTextures,
      nodes: tables.nodeCount,
      nullMeshes,
      skippedChannels: animationReport.skippedChannels,
      textures: textureByPath.size,
      unweightedVertices,
      warnings
    } satisfies ConversionReport
  };
};

export { AssetParseError };
