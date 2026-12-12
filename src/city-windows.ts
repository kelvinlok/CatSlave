import * as THREE from 'three';

// Keep the existing two draw calls for all the apartment windows. Each pane
// samples a different part of the same tile set for daylight and night glow.
const columns = 8, side = 32, width = columns * side;
let atlas: THREE.DataTexture | undefined;
let concrete: THREE.DataTexture | undefined;

// Vertical weather streaks and a recessed joint at each .85 m floor. Use
// world heights so the courses line up with the rows of inset windows.
export function finishFacade(mesh: THREE.Mesh, material: THREE.MeshStandardMaterial) {
  if (mesh.geometry.hasAttribute('uv')) return;
  if (!concrete) {
    const size = 128, pixels = new Uint8Array(size * size * 4);
    for (let x = 0; x < size; x++) for (let y = 0; y < size; y++) {
      const seam = Math.abs(y - 37);
      const streak = 12 * Math.sin(x * .59) + 9 * Math.cos(x * 1.28);
      const panel = x % 32 === 0 ? 38 : 0;
      const light = 226 - panel - 105 * Math.exp(-seam * .23) + streak * (1 - seam / size);
      const offset = 4 * (y * size + x);
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = light;
      pixels[offset + 3] = 255;
    }
    concrete = new THREE.DataTexture(pixels, size, size);
    concrete.name = 'Exterior | precast panels';
    concrete.wrapS = concrete.wrapT = THREE.RepeatWrapping;
    concrete.minFilter = THREE.LinearMipmapLinearFilter;
    concrete.magFilter = THREE.LinearFilter;
    concrete.generateMipmaps = concrete.needsUpdate = true;
  }
  const p = new THREE.Vector3(), position = mesh.geometry.getAttribute('position');
  const uv = new THREE.BufferAttribute(new Float32Array(position.count * 2), 2);
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    uv.setXY(i, (p.x + p.z) / 2.7, (p.y + 12) / .85);
  }
  mesh.geometry.setAttribute('uv', uv);
  material.map = concrete;
}

function apartments() {
  if (atlas) return atlas;
  const data = new Uint8Array(width * width * 4);
  for (let i = 0; i < columns * columns; i++) {
    const blinds = (i * 17) % 23, divider = 11 + (i * 7) % 10;
    const brightness = .47 + .53 * ((i * 37) % 64) / 63;
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const frame = x < 2 || x >= 30 || y < 2 || y >= 30 || x === divider || y === 22;
      const curtain = x < (i % 5) + 4 || x > 28 - i % 7;
      const shade = y > 30 - blinds && i % 3 === 0;
      const value = frame ? .055 : shade ? .35 + .1 * (y % 3)
        : curtain ? .54 + Math.cos(1.6 * x) * .12 : .74 + .26 * y / side;
      const offset = 4 * ((Math.floor(i / columns) * side + y) * width + i % columns * side + x);
      const luminance = Math.round(255 * value * brightness);
      data[offset] = luminance * (i % 7 === 0 ? .57 : 1);
      data[offset + 1] = luminance * (i % 3 === 1 ? .79 : 1);
      data[offset + 2] = luminance * (i % 3 === 1 ? .47 : 1);
      data[offset + 3] = 255;
    }
  }
  atlas = new THREE.DataTexture(data, width, width);
  atlas.name = 'Exterior | apartment blinds and mullions';
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.magFilter = THREE.LinearFilter;
  atlas.generateMipmaps = true;
  atlas.needsUpdate = true;
  return atlas;
}

export function finishCityWindows(mesh: THREE.Mesh, material: THREE.MeshStandardMaterial) {
  const { geometry } = mesh, positions = geometry.getAttribute('position');
  // lounge-window-exterior.py batches six four-vertex faces for each box.
  if (!positions || positions.count % 24 || geometry.hasAttribute('uv')) return;
  const uv = new THREE.BufferAttribute(new Float32Array(positions.count * 2), 2);
  const box = new THREE.Box3(), point = new THREE.Vector3();
  for (let i = 0; i < positions.count; i += 24) {
    box.makeEmpty();
    for (let j = i; j < i + 24; j++) box.expandByPoint(point.fromBufferAttribute(positions, j));
    const size = box.getSize(point);
    const across = size.x > size.z ? 'x' : 'z';
    if (size[across] < .05 || size.y < .05 || Math.min(size.x, size.z) > .06) return;
    const tile = i / 24 * 37 % (columns * columns);
    for (let j = i; j < i + 24; j++) {
      box.getParameter(point.fromBufferAttribute(positions, j), point);
      uv.setXY(j, (tile % columns + point[across]) / columns, (Math.floor(tile / columns) + point.y) / columns);
    }
  }
  geometry.setAttribute('uv', uv);
  material.map = material.emissiveMap = apartments();
  material.roughness = .19;
}
