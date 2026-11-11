import { describe, expect, test } from 'bun:test';

import { renderObjectCounts, trackUniformGroups } from './uniform-groups.ts';

describe('trackUniformGroups', () => {
  test('counts the live uniform buffers by name and size and forgets destroyed ones', () => {
    const calls: string[] = [];
    const info = {
      /** Stands in for three's `Info#createUniformBuffer`. */
      createUniformBuffer: (binding: object) => {
        calls.push(`create ${String(Object.keys(binding).length)}`);
      },
      /** Stands in for three's `Info#destroyUniformBuffer`. */
      destroyUniformBuffer: (binding: object) => {
        calls.push(`destroy ${String(Object.keys(binding).length)}`);
      }
    };
    const tracker = trackUniformGroups(info);
    const a = { byteLength: 288, name: 'objectGroup' };
    const b = { byteLength: 288, name: 'objectGroup' };

    info.createUniformBuffer(a);
    info.createUniformBuffer(b);
    info.createUniformBuffer({ byteLength: 64, name: 'renderGroup' });
    expect(tracker.counts()).toEqual({
      'objectGroup:288': 2,
      'renderGroup:64': 1
    });
    info.destroyUniformBuffer(a);
    expect(tracker.counts()['objectGroup:288']).toBe(1);
    expect(calls).toEqual(['create 2', 'create 2', 'create 2', 'destroy 2']);
  });

  test('counts render objects by parent, object and material and normalises generated group names', () => {
    const renderer = {
      _objects: {
        _renderObjects: new Set([
          {
            material: { type: 'MeshBasicNodeMaterial' },
            object: { name: 'ball', parent: { type: 'Group' }, type: 'Mesh' }
          },
          {
            material: { type: 'MeshBasicNodeMaterial' },
            object: { name: 'ball', parent: { type: 'Group' }, type: 'Mesh' }
          }
        ])
      }
    };

    expect(renderObjectCounts(renderer)).toEqual({
      'Group/ball:MeshBasicNodeMaterial': 2
    });

    const info = {
      /** Stands in for `Info#createUniformBuffer`. */
      createUniformBuffer: (binding: object) => Object.keys(binding).length,
      /** Stands in for `Info#destroyUniformBuffer`. */
      destroyUniformBuffer: (binding: object) => Object.keys(binding).length
    };
    const tracker = trackUniformGroups(info);

    info.createUniformBuffer({ byteLength: 1408, name: 'UniformBuffer_36' });
    expect(tracker.counts()).toEqual({ 'UniformBuffer:1408': 1 });
  });
});
