import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { applyLoungeAO, decodeLoungeAO } from '../src/lounge-ao';

describe('lounge diffuse visibility', () => {
  it('matches the shipped geometry and covers movable upholstery and fixed joinery', () => {
    const glb = readFileSync(new URL('../public/models/lounge.glb', import.meta.url));
    const scene = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
    const data = gunzipSync(readFileSync(new URL('../public/models/lounge-ao.bin.gz', import.meta.url)));
    const header = JSON.parse(data.subarray(4, data.readUInt32LE()).toString());
    expect(header.sha256, 'Re-run scripts/bake-lounge-ao.py after exporting the lounge')
      .toBe(createHash('sha256').update(glb).digest('hex'));
    const { vertices, atlas, corners } = decodeLoungeAO(Uint8Array.from(data).buffer);
    const materials = new Set<string>();
    for (const [name, samples] of vertices) {
      const node = scene.nodes.find((n: { name: string }) => n.name === name);
      const primitive = scene.meshes[node.mesh].primitives[0];
      const material = scene.materials[primitive.material];
      expect(samples.length, name).toBe(scene.accessors[primitive.attributes.POSITION].count);
      expect(node.extras?.contactShadow).toBeFalsy();
      expect(material.extensions?.KHR_materials_transmission).toBeUndefined();
      materials.add(material.name);
    }
    expect(materials.has('Cream loveseat upholstery')).toBe(true);
    expect(materials.has('Painted off-white joinery')).toBe(true);
    expect(atlas.channel).toBe(1);
    expect(atlas.image.data?.[0]).toBe(255);
    expect(corners['Lounge | Warm ivory plaster'].length).toBeGreaterThan(0);
    for (const [name, uv] of Object.entries(corners)) {
      const raw = vertices.get(name)!;
      expect(uv.every(([index]) => raw[index] === 255), `Avoid double darkening ${name}`).toBe(true);
      expect(uv.every(([, x, y]) => x > 0 && y > 0 &&
        x < atlas.image.width - 1 && y < atlas.image.height - 1), `Padded UV bounds for ${name}`).toBe(true);
    }
  });

  it('adds normalized byte colors, skips mismatches and preserves existing colors', () => {
    const root = new THREE.Group();
    const addMesh = (name: string) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial());
      mesh.userData.name = name;
      root.add(mesh);
      return mesh;
    };
    const valid = addMesh('valid'), changed = addMesh('changed'), painted = addMesh('painted'), wood = addMesh('wood');
    const grain = wood.material.map = new THREE.Texture();
    const original = new THREE.BufferAttribute(new Uint8Array(12), 3, true);
    painted.geometry.setAttribute('color', original);
    const ao = new Uint8Array([255, 112, 100, 230]);
    const atlas = new THREE.DataTexture(new Uint8Array(64), 4, 4);
    const shared = valid.material;
    applyLoungeAO(root, {
      vertices: new Map([['valid', ao], ['changed', new Uint8Array(3)], ['painted', ao], ['wood', ao]]),
      atlas, corners: { valid: [[0, 1, 2]], wood: [[0, 1, 2]] },
    });
    const colors = valid.geometry.getAttribute('color');
    expect(valid.material.vertexColors).toBe(true);
    expect(colors.getX(0)).toBe(1);
    expect(colors.getY(1)).toBeCloseTo(112 / 255);
    expect(colors.getZ(2)).toBeCloseTo(100 / 255);
    expect(valid.material.map).toBe(atlas);
    expect(wood.material.map).toBe(grain);
    expect(wood.material.aoMap).toBe(atlas);
    expect(shared.map).toBeNull();
    expect(valid.geometry.getAttribute('uv1').getY(0)).toBeCloseTo(2.5 / 4);
    expect(changed.geometry.hasAttribute('color')).toBe(false);
    expect(painted.geometry.getAttribute('color')).toBe(original);
  });
});
