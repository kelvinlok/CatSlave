import * as THREE from 'three';
import { readModelResponse } from './model-download';

/** Baked by scripts/bake-lounge-ao.py in the exported mesh's vertex order. */
type Corners = Record<string, [index: number, x: number, y: number][]>;
interface LoungeAO {
  vertices: Map<string, Uint8Array>;
  atlas: THREE.DataTexture;
  corners: Corners;
}

function grayscale(light: Uint8Array, channels = 3) {
  const rgb = new Uint8Array(light.length * channels);
  for (let i = 0, j = 0; i < light.length; i++, j += channels) {
    rgb[j] = rgb[j + 1] = rgb[j + 2] = light[i];
    if (channels === 4) rgb[j + 3] = 255;
  }
  return rgb;
}

export function decodeLoungeAO(buffer: ArrayBuffer): LoungeAO {
  const offset = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, offset - 4)));
  const vertices = new Map<string, Uint8Array>();
  let start = offset;
  for (const [name, count] of header.meshes as [string, number][]) {
    vertices.set(name, new Uint8Array(buffer, start, count));
    start += count;
  }
  const [height, width] = header.atlas;
  if (start + width * height !== buffer.byteLength) throw new Error('Unexpected lounge AO size');
  const atlas = new THREE.DataTexture(grayscale(new Uint8Array(buffer, start), 4), width, height);
  atlas.name = 'Lounge | wall occlusion';
  atlas.channel = 1;
  atlas.minFilter = atlas.magFilter = THREE.LinearFilter;
  atlas.needsUpdate = true;
  return { vertices, atlas, corners: header.corners };
}

/** Fetch alongside the room. Missing or unsupported data leaves the original surfaces intact. */
export async function loadLoungeAO(signal: AbortSignal): Promise<LoungeAO | undefined> {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}models/lounge-ao.bin.gz`, { signal, priority: 'low' });
    if (response.ok) return decodeLoungeAO(await readModelResponse(response));
  } catch { /* An optional detail must not prevent the room from loading. */ }
}

export function applyLoungeAO(root: THREE.Group, values?: LoungeAO) {
  if (!values) return;
  root.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshStandardMaterial)) return;
    // GLTFLoader keeps the original name here, before sanitizing for animation bindings.
    const light = values.vertices.get(mesh.userData.name);
    if (!light || light.length !== mesh.geometry.getAttribute('position').count || mesh.geometry.hasAttribute('color')) return;
    mesh.geometry.setAttribute('color', new THREE.BufferAttribute(grayscale(light), 3, true));
    mesh.material.vertexColors = true;
    const corners = values.corners[mesh.userData.name];
    if (!corners || mesh.material.aoMap || mesh.geometry.hasAttribute('uv1')) return;
    // Unmapped faces sample the neutral corner. Large panels have isolated,
    // padded UV islands, with texel centres aligned to their vertices.
    const uv = new THREE.BufferAttribute(new Float32Array(light.length * 2), 2);
    const { width, height } = values.atlas.image;
    for (const [index, x, y] of corners) uv.setXY(index, (x + .5) / width, (y + .5) / height);
    mesh.geometry.setAttribute('uv1', uv);
    mesh.material = mesh.material.clone(); // Movable items can share the original wood.
    if (mesh.material.map) mesh.material.aoMap = values.atlas;
    else mesh.material.map = values.atlas;
  });
}
