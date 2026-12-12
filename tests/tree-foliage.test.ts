import { expect, it } from 'vitest';
import { evergreenGeometry } from '../src/tree-foliage';
import { FURNITURE_DEFINITIONS } from '../src/room-layout';

it('keeps the fir canopy inside its movable footprint with stable cutouts and normals', () => {
  const tree = evergreenGeometry();
  const position = tree.getAttribute('position');
  const footprint = FURNITURE_DEFINITIONS.find(item => item.id === 'christmas-tree')!.footprints[0];
  let radius = 0;
  for (let i = 0; i < position.count; i++) {
    radius = Math.max(radius, Math.hypot(position.getX(i), position.getZ(i)));
  }
  expect(radius).toBeLessThanOrEqual(footprint.maxX);
  expect(radius).toBeGreaterThan(.6);
  tree.computeBoundingBox();
  expect(tree.boundingBox!.min.y).toBeGreaterThan(.12);
  expect(tree.boundingBox!.max.y).toBeGreaterThan(2.38);
  expect(tree.boundingBox!.max.y).toBeLessThan(2.6);
  for (const name of ['uv', 'normal', 'color']) {
    const attribute = tree.getAttribute(name);
    expect(attribute.count).toBe(position.count);
    expect(attribute.array.every(Number.isFinite)).toBe(true);
  }
  expect(tree.index!.array.every(i => i < position.count)).toBe(true);
  expect(tree.index!.count / 3).toBeLessThan(10944); // authored branch skirts
  expect(position.array).toEqual(evergreenGeometry().getAttribute('position').array);
});
