import * as THREE from 'three';
import layout from '../assets/lounge/layout.json';

type Detail = 'linen' | 'oak' | 'plaster';
const tiles = new Map<Detail, THREE.DataTexture>();
const size = 256;

// Periodic value noise. The same edge samples feed the relief normals and all
// mip levels, including on the back and underside of the furniture.
function noise(cellsX: number, cellsY: number, random: () => number) {
  const grid = Float32Array.from({ length: cellsX * cellsY }, random);
  const values = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y * cellsY / size, row = Math.floor(v);
    const a = row * cellsX, b = (row + 1) % cellsY * cellsX;
    const t = (v - row) ** 2 * (3 - 2 * (v - row));
    for (let x = 0; x < size; x++) {
      const u = x * cellsX / size, l = Math.floor(u), r = (l + 1) % cellsX;
      const s = (u - l) ** 2 * (3 - 2 * (u - l));
      values[y * size + x] = (grid[a + l] * (1 - s) + grid[a + r] * s) * (1 - t)
        + (grid[b + l] * (1 - s) + grid[b + r] * s) * t;
    }
  }
  return values;
}

// One CPU-backed tile per finish, shared across all GLB batches. RG holds a
// surface gradient, B modulates the authored dye and A varies roughness.
function detailTile(kind: Detail) {
  const cached = tiles.get(kind);
  if (cached) return cached;
  let seed = 0x39b27;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  const warp = noise(6, 5, random);
  const fibre = kind === 'oak' ? noise(12, 100, random) : noise(32, 32, random);
  const height = new Float32Array(size * size);
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
    const fine = random(), wide = warp[i], tuft = fibre[i];
    let shade: number;
    if (kind === 'linen') {
      // Alternating yarns at the crossings, with longer ridges in the nap.
      const weft = Math.cos(Math.PI * (x + .5 * wide) / 2);
      const thread = Math.cos(Math.PI * (y + .5 * tuft) / 2);
      const weave = weft + thread + .45 * weft * thread;
      shade = 29 * wide + 40 * tuft + 29 * weave + 58 * fine;
      height[i] = .26 * weave + .29 * tuft + .43 * fine;
    } else if (kind === 'oak') {
      // Meandering growth bands, dark latewood and fine open pores.
      const ring = (y / size * 12 + wide * .37 + .07 * tuft) * 2 * Math.PI;
      const vein = Math.cos(ring) * .5 + .5;
      const dark = (vein * vein * vein) ** 2, pore = Math.max(0, tuft + fine * .22 - .36);
      shade = 27 * wide + 43 * tuft + 42 * vein - 106 * dark - 68 * pore + 22 * fine;
      height[i] = .18 * vein - .41 * dark + .18 * tuft - .51 * pore + .08 * fine;
    } else {
      shade = 33 * wide + 20 * tuft + 65 * fine;
      height[i] = .42 * fine + .48 * tuft;
    }
    data[4 * i + 2] = 128 + shade;
    data[4 * i + 3] = 128 - shade * .66 + tuft * 38;
  }
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
    data[4 * i] = 128 + 115 * (height[y * size + (x + size - 1) % size] - height[y * size + (x + 1) % size]);
    data[4 * i + 1] = 128 + 115 * (height[(i + height.length - size) % height.length] - height[(i + size) % height.length]);
  }
  const tile = new THREE.DataTexture(new Uint8Array(data.buffer), size, size);
  tile.name = `Lounge | ${kind} finish`;
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  tile.generateMipmaps = true;
  tile.magFilter = THREE.LinearFilter;
  tile.minFilter = THREE.LinearMipmapLinearFilter;
  tile.needsUpdate = true;
  tiles.set(kind, tile);
  return tile;
}

// The room export batches many primitives into a mesh. Their UVs differ in
// scale and some have none. Project in real units in the mesh's own frame so
// the grain follows furniture as it is moved and rotated in the room editor.
const varyings = `
  varying vec3 vFinishPoint, vFinishNormal, vFinishScale;
  #ifdef LOUNGE_SHELL
    varying vec3 vFinishRoom;
  #endif
`;
const vertex = `
  #include <begin_vertex>
  vFinishScale = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
  vFinishPoint = position * vFinishScale;
  vFinishNormal = normalize(normal / vFinishScale);
  #ifdef LOUNGE_SHELL
    vFinishRoom = (modelMatrix * vec4(position, 1.)).xyz;
  #endif
`;
const fragment = `
  #include <normal_fragment_maps>
  vec3 w = vFinishNormal * vFinishNormal;
  w *= w;
  w /= max(dot(w, vec3(1.)), .0001);
  vec3 p = vFinishPoint * finish.x;
  vec4 a = (texture2D(finishMap, p.zy) - 0.502) * w.x;
  vec4 b = (texture2D(finishMap, p.xz) - 0.502) * w.y;
  vec4 c = (texture2D(finishMap, p.xy) - 0.502) * w.z;
  vec3 slope = vec3(b.x + c.x, a.y + c.y, a.x + b.y);
  vec3 bump = normalMatrix * (slope * vFinishScale);
  normal = normalize(normal + faceDirection * finish.y * (bump - normal * dot(normal, bump)));
  diffuseColor.rgb *= 1. + (a.b + b.b + c.b) * finish.z;
  roughnessFactor = clamp(roughnessFactor + (a.a + b.a + c.a) * .25, .15, 1.);
  // Cloth catches light along the grazing edge of a cushion.
  float grazing = 1. - saturate(dot(normal, normalize(vViewPosition)));
  diffuseColor.rgb += (diffuseColor.rgb + .08) * finish.w * grazing * grazing;

  #ifdef LOUNGE_SHELL
    // Bounce from the cove strips at 5.24 m. Distance to the actual runs keeps
    // the effect local without another row of per-pixel lights.
    vec3 q = vFinishRoom;
    float mainWall = min(abs(abs(q.x + 1.4) - 6.23), abs(abs(q.z) - 7.83));
    mainWall = max(mainWall, max(abs(q.x + 1.4) - 6.23, abs(q.z) - 7.83));
    float wing = max(min(abs(q.x - 9.22), abs(abs(q.z - 2.5) - 4.83)),
      max(5. - q.x, abs(q.z - 2.5) - 4.83));
    float recess = max(abs(q.x - 1.265), abs(q.z + 4.55) - 3.41);
    float edge = min(min(mainWall, wing), recess);
    float h = q.y - 5.24;
    float wash = 1. / (1. + 16. * (edge * edge + h * h));
    float ceiling = smoothstep(5.12, 5.36, q.y);
    diffuseColor.rgb *= .73 + .27 * smoothstep(0., .44, q.y);
    totalEmissiveRadiance += diffuseColor.rgb *
      (vec3(.62, .385, .18) * wash + vec3(.115, .088, .061) * ceiling);
  #endif
`;

function finish(material: THREE.MeshStandardMaterial, kind: Detail, repeat: number,
  strength: number, contrast: number, nap = 0, shell = false) {
  const map = detailTile(kind);
  const settings = new THREE.Vector4(repeat, strength, contrast, nap);
  const header = (shell ? '#define LOUNGE_SHELL\n' : '') + varyings;
  material.onBeforeCompile = shader => {
    shader.uniforms.finishMap = { value: map };
    shader.uniforms.finish = { value: settings };
    shader.vertexShader = header + shader.vertexShader.replace('#include <begin_vertex>', vertex);
    shader.fragmentShader = header + `
      uniform sampler2D finishMap;
      uniform vec4 finish;
      uniform mat3 normalMatrix;
    ` + shader.fragmentShader.replace('#include <normal_fragment_maps>', fragment);
  };
  material.customProgramCacheKey = () => shell ? 'lounge-shell' : 'lounge-finish';
}

// The artificial leaves in build-lounge.py are four-triangle fans with hard
// normals. The window tree has smooth six-triangle fans. Keep the same faces,
// positions and baked visibility while rounding the shading over each fold.
function leafCoordinates(geometry: THREE.BufferGeometry) {
  const normals = geometry.getAttribute('normal');
  const split = geometry.index?.count === normals.count;
  const width = split ? 12 : 7;
  if (normals.count % width || (!split && geometry.index?.count !== normals.count / 7 * 18)) return;
  const uv = new Float32Array(normals.count * 2);
  const axis = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i < normals.count; i += width) {
    if (!split) {
      uv.set([0, 0, -1, .3, -.6, .72, 0, 1, .6, .72, 1, .3, 0, .5], i * 2);
      continue;
    }
    uv.set([0, 0, 0, 0, -1, .5, -1, .5, 0, 1, 0, 1, 1, .5, 1, .5, 0, .5, 0, .5, 0, .5, 0, .5], i * 2);
    for (let j = 0; j < width; j += 2) {
      const count = j === 8 ? 4 : 2;
      axis.set(0, 0, 0);
      for (let k = 0; k < count; k++) axis.add(v.fromBufferAttribute(normals, i + j + k));
      axis.normalize();
      for (let k = 0; k < count; k++) normals.setXYZ(i + j + k, axis.x, axis.y, axis.z);
      if (count === 4) break;
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function leafFinish(material: THREE.MeshStandardMaterial) {
  material.roughness = .62;
  material.customProgramCacheKey = () => 'lounge-foliage';
  material.onBeforeCompile = shader => {
    const header = 'varying vec2 vBlade;\n';
    shader.vertexShader = header + shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n vBlade = uv;');
    shader.fragmentShader = header + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float width = max(fwidth(vBlade.x), .04);
      float rib = 1. - smoothstep(0., width, abs(vBlade.x));
      float branches = vBlade.y * 7. - abs(vBlade.x) * 1.35;
      float veins = smoothstep(.36, .5, abs(fract(branches) - .5)) * (1. - smoothstep(.2, .8, fwidth(branches)));
      diffuseColor.rgb *= .76 + .57 * vBlade.y + min(.06 / width, .65) * rib + .18 * veins;
      // A small transmitted component keeps thin leaves readable from below.
      totalEmissiveRadiance += diffuseColor.rgb * vec3(.19, .225, .13);
    `);
  };
}

// A backing just above both runs of acoustic tiles keeps daylight and sky
// geometry from showing through the narrow joints. Clones must ignore picks.
class CeilingBacking extends THREE.Mesh {
  override raycast() {}
}

function ceilingBacking() {
  // Tile undersides are 2 cm below the nominal room height. Recess the
  // backing 4 mm so that the strip of exposed bevel catches a soft edge.
  const y = layout.bounds.height - .016;
  const geometry = new THREE.BufferGeometry();
  const points = [layout.mainRoom, layout.sunroom].flatMap(({ minX, maxX, minZ, maxZ }) =>
    [minX, y, minZ, maxX, y, minZ, maxX, y, maxZ, minX, y, maxZ]);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  const backing = new CeilingBacking(geometry, new THREE.MeshBasicMaterial({ color: '#887a6b', toneMapped: false }));
  backing.name = 'Lounge | ceiling tile backing';
  backing.userData.editorHide = true;
  return backing;
}

/** Run once on the source asset before shader preparation and room cloning. */
export function prepareLoungeSurfaces(root: THREE.Group) {
  const seen = new Set<THREE.Material>();
  let bedLeaf: THREE.MeshStandardMaterial | undefined;
  root.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const material = object.material;
    if (!(material instanceof THREE.MeshStandardMaterial)) return;
    const name = material.name;
    if (name.startsWith('Foliage ')) {
      // The petal beds reuse Foliage 2 for a sewn leaf. Give them textile nap
      // without changing the material shared by leaves in the tree.
      if (object.parent?.userData.furnitureId?.startsWith('bed-')) {
        if (!bedLeaf) {
          bedLeaf = material.clone();
          finish(bedLeaf, 'linen', 1.28, .63, 1.05, .58);
        }
        object.material = bedLeaf;
        return;
      }
      if (!object.geometry.hasAttribute('uv')) leafCoordinates(object.geometry);
    }
    if (seen.has(material)) return;
    seen.add(material);
    if (name.startsWith('Foliage ')) {
      leafFinish(material);
    } else if (/^(Warm ivory plaster|Painted off-white joinery|Entry \| vestibule plaster)/.test(name)) {
      const paint = name === 'Painted off-white joinery';
      finish(material, 'plaster', paint ? 1.2 : .68, paint ? .11 : .24, paint ? .28 : .51, 0, true);
    } else if (/^(Pale oak furniture|Walnut cubby carcass|Pod \| honey bentwood|Window tree \| warm timber roof)/.test(name)) {
      material.roughness = name.startsWith('Walnut') ? .48 : .53;
      finish(material, 'oak', 1.16, .29, .99);
    } else if (/fabric|upholstery|slipcover|piping|petals|flower (centers|bed)|linen|cushions|^Blanket \|/.test(name)) {
      const plush = /petals|flower/.test(name);
      finish(material, 'linen', plush ? 1.28 : 1.85, plush ? .63 : .45, plush ? 1.05 : .78, plush ? .58 : .36);
    } else if (/sisal|Sisal|running liner/.test(name)) {
      finish(material, 'linen', 2.4, .52, .74, .14);
    } else if (/powder-coated|textured cabinet|satin white shell|tubular frame/.test(name)) {
      finish(material, 'plaster', 2.5, .12, .19);
    }
  });
  root.add(ceilingBacking());
}
