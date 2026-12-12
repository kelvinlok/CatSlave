import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCat } from '../src/cat-model';
import { PALETTE } from '../src/config';
import { GroundShadows } from '../src/ground-shadows';
import { finishOakFloor, loadOakFinish } from '../src/oak-floor';
import { FURNITURE_DEFINITIONS, furnitureFootprints } from '../src/room-layout';
import { WindowLight } from '../src/window-light';

function contacts({ mesh }: GroundShadows) {
  return Array.from({ length: mesh.count }, (_, index) => {
    const transform = new THREE.Matrix4();
    mesh.getMatrixAt(index, transform);
    const { x, z } = new THREE.Vector3().setFromMatrixPosition(transform);
    const width = new THREE.Vector3().setFromMatrixColumn(transform, 0).length();
    return { x, z, width, opacity: mesh.geometry.getAttribute('shade').getX(index) };
  });
}

describe('floor contacts', () => {
  it('follows the rotated, off-centre sofa footprint and clears stored furniture', () => {
    const shadows = new GroundShadows(), sofa = new THREE.Group();
    const furniture = new Map([['sofa', sofa]]);
    const definition = FURNITURE_DEFINITIONS.find(item => item.id === 'sofa')!;
    for (const pose of [{ x: 0, z: 0, turn: 0 }, { x: 1, z: 3, turn: 1 }] as const) {
      sofa.position.set(pose.x, 0, pose.z);
      sofa.rotation.y = pose.turn * Math.PI / 2;
      shadows.begin(furniture);
      shadows.finish(new Map());
      const [footprint] = furnitureFootprints(definition, pose);
      expect(shadows.mesh.count).toBeGreaterThan(0);
      for (const contact of contacts(shadows)) {
        expect(contact.x).toBeCloseTo((footprint.minX + footprint.maxX) / 2);
        expect(contact.z).toBeCloseTo((footprint.minZ + footprint.maxZ) / 2);
      }
    }
    sofa.visible = false;
    shadows.begin(furniture);
    shadows.finish(new Map());
    expect(shadows.mesh.count).toBe(0);
  });

  it('clears contacts for hidden decorations inside visible wrappers and hidden food bowls', () => {
    const shadows = new GroundShadows(), tree = new THREE.Group(), bowl = new THREE.Group();
    const furniture = new Map([['christmas-tree', new THREE.Group().add(tree)]]);
    const bowls = new Map([[1, bowl]]);
    bowl.position.set(-2, 0, 1);
    shadows.begin(furniture);
    shadows.finish(bowls);
    expect(shadows.mesh.count).toBeGreaterThan(1);
    tree.visible = false;
    shadows.begin(furniture);
    shadows.finish(bowls);
    expect(contacts(shadows)).toMatchObject([{ x: -2, z: 1 }]);
    bowl.visible = false;
    shadows.begin(furniture);
    shadows.finish(bowls);
    expect(shadows.mesh.count).toBe(0);
  });

  it('tracks each paw in world space and softens the body shadow during a jump', () => {
    const shadows = new GroundShadows(), model = createCat(PALETTE[0]);
    const { root, paws } = model;
    root.position.set(2, 0, -3);
    root.scale.setScalar(.52);
    root.rotation.y = Math.PI / 2;
    const frame = () => {
      shadows.begin();
      shadows.cat(model);
      shadows.finish(new Map());
      return contacts(shadows);
    };
    const [body, ...feet] = frame();
    expect(feet).toHaveLength(paws.length);
    paws.forEach((paw, i) => {
      const foot = paw.getWorldPosition(new THREE.Vector3());
      expect(feet[i].x).toBeCloseTo(foot.x);
      expect(feet[i].z).toBeCloseTo(foot.z);
    });
    paws[0].position.y += .15;
    expect(frame()[1].opacity).toBeLessThan(feet[0].opacity);
    paws[0].position.y += .5;
    expect(frame().slice(1)).toEqual(feet.slice(1));
    root.position.y = .45;
    const airborne = frame();
    expect(airborne).toHaveLength(1);
    expect(airborne[0].opacity).toBeLessThan(body.opacity);
    expect(airborne[0].width).toBeGreaterThan(body.width);
    root.position.y = 2;
    expect(frame()).toHaveLength(0);
    root.position.y = 0;
    root.visible = false;
    expect(frame()).toHaveLength(0);
  });
});

describe('optional oak finish', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  function floor(name = 'Oak plank tone 0') {
    return new THREE.Mesh(new THREE.BoxGeometry(.4, .05, 1.8),
      new THREE.MeshStandardMaterial({ name, map: new THREE.Texture() }));
  }

  it.each(['diffuse', 'normal'])('preserves the authored surface when the %s image fails', async missing => {
    vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async url => {
      if (url.includes(missing)) throw new Error('Missing image');
      return new THREE.Texture<HTMLImageElement>();
    });
    const plank = floor(), map = plank.material.map, uv = plank.geometry.getAttribute('uv');
    const finish = await loadOakFinish();
    expect(finish).toBeUndefined();
    finishOakFloor(new THREE.Group().add(plank), finish);
    expect(plank.material.map).toBe(map);
    expect(plank.material.normalMap).toBeNull();
    expect(plank.geometry.getAttribute('uv')).toBe(uv);
  });

  it('shares colour and relief across boards, varies their cuts and leaves other oak alone', async () => {
    const diffuse = new THREE.Texture<HTMLImageElement>(), normal = new THREE.Texture<HTMLImageElement>();
    vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async url =>
      url.includes('normal') ? normal : diffuse);
    const a = floor(), b = floor('Oak plank tone 5'), shelf = floor('Pale oak furniture');
    const original = shelf.material.map;
    // The first two columns in build-lounge.py are staggered by .63 m.
    a.position.set(-4.75, 0, -7);
    b.position.set(-4.25, 0, -6.37);
    finishOakFloor(new THREE.Group().add(a, b, shelf), await loadOakFinish());
    for (const board of [a, b]) {
      expect(board.material.map).toBe(diffuse);
      expect(board.material.normalMap).toBe(normal);
    }
    expect(diffuse.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(normal.colorSpace).toBe(THREE.NoColorSpace);
    expect(a.geometry.getAttribute('uv').array).not.toEqual(b.geometry.getAttribute('uv').array);
    expect(shelf.material.map).toBe(original);
    expect(shelf.material.normalMap).toBeNull();
  });
});

it('projects the window by day, fills evenly at night and restores the same daylight beam', () => {
  const key = new WindowLight(new THREE.Scene()), light = key.light;
  key.update(1, 0);
  const texture = light.map as THREE.DataTexture;
  const pixels = texture.image.data as Uint8Array;
  const day = pixels.slice(), intensity = light.intensity, version = texture.version;
  // Sample the projected texture at actual glazing, frame and sill coordinates.
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
  light.shadow.updateMatrices(light);
  const sample = (y: number, z: number) => {
    const ndc = new THREE.Vector3(9.33, y, z).project(light.shadow.camera);
    const { width, height } = texture.image;
    const column = Math.floor((ndc.x + 1) * width / 2);
    const row = Math.floor((ndc.y + 1) * height / 2);
    return pixels[4 * (row * width + column)];
  };
  expect(sample(2, 3.8)).toBeGreaterThan(sample(2, 2.5));
  expect(sample(2, 2.5)).toBeGreaterThan(sample(1, 3.8));
  key.update(1, 0);
  expect(texture.version).toBe(version);
  key.update(0, 0);
  expect(light.intensity).toBeGreaterThan(0);
  expect(light.intensity).toBeLessThan(intensity);
  expect(pixels.every(value => value === 255)).toBe(true);
  key.update(1, 0);
  expect(light.map).toBe(texture);
  expect(light.intensity).toBeCloseTo(intensity);
  expect(pixels.every((value, i) => value === day[i])).toBe(true);
});
