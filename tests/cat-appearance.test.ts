import { expect, it } from 'vitest';
import * as THREE from 'three';
import { finishCatMaterials, restoreCatFibres } from '../src/cat-appearance';

function mesh(name: string, geometry: THREE.BufferGeometry, physical = false) {
  const material = physical ? new THREE.MeshPhysicalMaterial() : new THREE.MeshStandardMaterial();
  material.name = name;
  return new THREE.Mesh(geometry, material);
}

function uniforms(material: THREE.Material) {
  const shader = { ...THREE.ShaderLib.physical, uniforms: {} } as Parameters<THREE.Material['onBeforeCompile']>[0];
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader.uniforms;
}

it('maps each eye independently in its exported proportions and restores one shared groom tile', () => {
  const scene = new THREE.Group();
  const left = mesh('Cat | green iris', new THREE.SphereGeometry(1, 8, 4).scale(.06,.04,.02).translate(-.166,1,.8), true);
  const right = new THREE.Mesh(left.geometry.clone().translate(.332,0,0), left.material);
  const coat = mesh('Cat | short dense coat', new THREE.SphereGeometry());
  const nose = mesh('Cat | pink leather', new THREE.SphereGeometry());
  const dot = mesh('Eye catchlight 0', new THREE.SphereGeometry());
  scene.add(coat, left, right, dot, nose);
  finishCatMaterials(scene);
  const a = left.geometry.getAttribute('irisPlane'), b = right.geometry.getAttribute('irisPlane');
  expect(a.count).toBe(left.geometry.getAttribute('position').count);
  for (let i = 0; i < a.count; i++) {
    expect(a.getX(i)).toBeCloseTo(b.getX(i), 5);
    expect(a.getY(i)).toBeCloseTo(b.getY(i), 5);
  }
  expect(dot.material.visible).toBe(false);
  const map = uniforms(coat.material).catFibres.value as THREE.DataTexture;
  expect(uniforms(nose.material).catFibres.value).toBe(map);
  expect(uniforms(right.material).catFibres.value).toBe(map);
  const version = map.version;
  restoreCatFibres();
  expect(map.version).toBeGreaterThan(version);
});

it('lifts the short groom once about its root and keeps its bounds, indices and skin weights intact', () => {
  const scene = new THREE.Group(), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    -.001,0,0, .001,0,0, .0005,.004,0, .0005,.004,0, -.0005,.004,0, -.0005,.004,0, 0,.01,0,
  ], 3));
  const weights = new THREE.Float32BufferAttribute(new Float32Array(28), 4);
  g.setAttribute('skinWeight', weights);
  g.setIndex([0,1,2, 0,2,4, 5,3,6]);
  const index = g.index;
  const hairs = mesh('Cat | tapered guard hairs', g);
  scene.add(hairs, hairs.clone());
  finishCatMaterials(scene);
  const p = g.getAttribute('position'), tip = p.getY(6);
  expect(tip).toBeGreaterThan(.01);
  expect(p.getX(0) + p.getX(1)).toBeCloseTo(0);
  expect(g.boundingBox!.max.y).toBe(tip);
  expect(g.getAttribute('skinWeight')).toBe(weights);
  expect(g.index).toBe(index);
  finishCatMaterials(scene);
  expect(p.getY(6)).toBe(tip);
});
