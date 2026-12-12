import { expect, it } from 'vitest';
import * as THREE from 'three';
import { prepareLoungeSurfaces } from '../src/lounge-surfaces';
import { finishCityWindows, finishFacade } from '../src/city-windows';

it('aligns facade courses in world space and reuses window detail for the night emission', () => {
  const box = (depth: number, height: number, width: number) => {
    const geometry = new THREE.BoxGeometry(depth, height, width);
    geometry.deleteAttribute('uv');
    return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
  };
  const wall = box(3, 17, 3);
  wall.position.y = -3.5;
  wall.updateMatrixWorld();
  finishFacade(wall, wall.material);
  const v = wall.geometry.getAttribute('uv');
  const heights = Array.from({ length: v.count }, (_, i) => v.getY(i));
  expect(Math.min(...heights)).toBeCloseTo(0);
  expect(Math.max(...heights)).toBeCloseTo(20);
  const front = box(.024, .48, .35), side = box(.45, .48, .025);
  for (const pane of [front, side]) {
    finishCityWindows(pane, pane.material);
    expect(pane.material.map?.generateMipmaps).toBe(true);
    expect(pane.material.emissiveMap).toBe(pane.material.map);
    const uv = pane.geometry.getAttribute('uv');
    expect(uv.array.every(t => Number.isFinite(t) && t >= 0 && t <= 1)).toBe(true);
  }
  expect(front.material.map).toBe(side.material.map);
});

function surface(root: THREE.Group, name: string) {
  const material = new THREE.MeshStandardMaterial({ name, vertexColors: true, map: new THREE.Texture() });
  root.add(new THREE.Mesh(new THREE.BoxGeometry(), material));
  return material;
}

function finishMap(material: THREE.MeshStandardMaterial) {
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader.uniforms.finishMap?.value as THREE.DataTexture | undefined;
}

it('shares mipmapped room finishes without replacing author textures or baked visibility', () => {
  const root = new THREE.Group();
  const seat = surface(root, 'Cream loveseat upholstery');
  const blanket = surface(root, 'Blanket | woven ivory rust and blue yarn');
  const map = blanket.map;
  const wood = surface(root, 'Pale oak furniture');
  const plaster = surface(root, 'Warm ivory plaster');
  const original = ['Oak plank tone 0', 'Cat photo | Miller', 'Exterior | lit windows',
    'Window | clear exterior glazing', 'Warm cove LED diffusers'].map(name => surface(root, name));
  prepareLoungeSurfaces(root);
  expect(blanket.map).toBe(map);
  expect(blanket.vertexColors).toBe(true);
  const textile = finishMap(seat);
  expect(textile).toBe(finishMap(blanket));
  const finishes = new Set([textile, finishMap(wood), finishMap(plaster)]);
  expect(finishes.size).toBe(3);
  for (const tile of finishes) {
    expect(tile?.image.data).toBeInstanceOf(Uint8Array);
    expect(tile?.generateMipmaps).toBe(true);
    expect(tile?.wrapS).toBe(THREE.RepeatWrapping);
    expect(tile?.wrapT).toBe(THREE.RepeatWrapping);
  }
  for (const material of original) expect(finishMap(material)).toBeUndefined();
});

it('keeps the ceiling backing out of the editor and raycasts after instancing the room', () => {
  const source = new THREE.Group();
  prepareLoungeSurfaces(source);
  const room = source.clone(true);
  const backing = room.getObjectByName('Lounge | ceiling tile backing')!;
  expect(backing.userData.editorHide).toBe(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 1, 0));
  expect(ray.intersectObject(room)).toHaveLength(0);
});
