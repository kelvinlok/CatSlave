import * as THREE from 'three';

function randomSource() {
  let state = 2412;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// A single cutout for all the boughs. Keep the source canvas alive for WebGL
// context restoration. The opaque twig also holds together in smaller mips.
function firSpray() {
  const random = randomSource();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const stroke = (x: number, y: number, dx: number, dy: number, width: number, color: string) => {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + dx, y + dy); ctx.stroke();
  };
  const pine = ['#153e2c', '#2c583e', '#386a49', '#498055', '#689361'];
  function sprig(x: number, y: number, dx: number, dy: number) {
    const length = Math.hypot(dx, dy);
    stroke(x, y, dx, dy, 6, '#384833');
    const needles = Math.ceil(length * .6);
    for (let j = 0; j < needles; j++) {
      const t = j / needles, size = (11 + random() * 11) / length;
      const spread = (j % 2 ? 1 : -1) * (1 - .56 * t);
      const u = (dx * .74 - dy * spread) * size;
      const v = (dy * .74 + dx * spread) * size;
      const color = pine[Math.floor(random() * 3 + 1.65 * t)];
      stroke(x + t * dx, y + t * dy, u, v, 1.9 + random() * 1.35, color);
    }
  }
  for (let row = 0; row < 8; row++) {
    for (const side of [-1, 1]) {
      const y = 256 - row * 26 - random() * 11;
      const reach = (y / 256) ** .65;
      sprig(128, y, side * reach * (75 + random() * 18), -reach * (55 + random() * 36));
    }
  }
  sprig(128, 256, 0, -234);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

// In the Blender export the lower tier is at 35 cm and the star starts at
// 2.38 m. Fit the new canopy to the ornament positions in that same frame.
function radius(y: number) { return .64 - .284 * (y - .35); }

export function evergreenGeometry() {
  const random = randomSource();
  const positions: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = [];
  for (let layer = 0; layer < 27; layer++) {
    const h = .35 + layer * .079;
    const count = Math.ceil(5 + radius(h) * 30);
    for (let n = 0; n < count; n++) {
      const angle = (n + random() * .33) * Math.PI * 2 / count + layer * 2.4;
      const x = Math.cos(angle), z = Math.sin(angle);
      const y = h + (random() - .5) * .08;
      const r = Math.min(.63, radius(h) * (.86 + random() * .21));
      const width = .049 + r * .165;
      const droop = .07 + r * .25 - random() * .095;
      // Two crossed, bent sprays per branch. Darken the roots where sunlight
      // cannot penetrate; vary the roll so the canopy also reads from above.
      const roll = random() * .9 - .45;
      for (const tilt of [roll, roll + 1.27]) {
        const start = positions.length / 3;
        const tint = .73 + random() * .53;
        for (let row = 0; row < 3; row++) {
          const t = row / 2, distance = r * (.42 + .58 * t);
          const light = tint * (.22 + t * .95);
          for (const side of [-1, 1]) {
            const offset = side * width * Math.cos(tilt);
            positions.push(distance * x - z * offset,
              y + (1 - t) * droop + side * width * Math.sin(tilt) - .024 * (row % 2),
              distance * z + x * offset);
            uvs.push((side + 1) / 2, t);
            colors.push(light, light, light);
          }
        }
        for (const a of [start, start + 2]) indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Keep the three original animated emission channels but trade their solid
// emissive tubes for small lamps on a fine, slightly sagging copper wire.
function stringLights() {
  const path: THREE.Vector3[] = [];
  const bulb = new THREE.IcosahedronGeometry(.014, 0).getAttribute('position');
  const channels: number[][] = [[], [], []];
  for (let i = 0; i <= 192; i++) {
    const t = i / 192, a = t * Math.PI * 2 * 5.2;
    const y = .39 + 2.01 * t + .018 * Math.sin(a * 4);
    const r = radius(y) * .985 + .011;
    const p = new THREE.Vector3(r * Math.cos(a), y, -r * Math.sin(a));
    path.push(p);
    if (i % 2) continue;
    const channel = channels[(i / 2) % 3];
    for (let j = 0; j < bulb.count; j++) {
      channel.push(p.x + bulb.getX(j), p.y + bulb.getY(j), p.z + bulb.getZ(j));
    }
  }
  const wire = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path), 192, .002, 4);
  const lights = channels.map(positions => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    return geometry;
  });
  return { lights, wire, bulbs: path.filter((_, i) => i % 2 === 0) };
}

// Only the solid bulbs should count towards picking. All halos share one
// additive draw, with depth testing so the far side stays behind the foliage.
class LightHalos extends THREE.Points {
  override raycast() {}
}

function glow(positions: THREE.Vector3[]) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const halo = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  halo.addColorStop(0, '#ffebadff');
  halo.addColorStop(.18, '#ffbf57ca');
  halo.addColorStop(.43, '#ff983e50');
  halo.addColorStop(1, '#ff882200');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 64, 64);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const points = new LightHalos(new THREE.BufferGeometry().setFromPoints(positions), new THREE.PointsMaterial({
    map, size: .135, opacity: .32, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  points.userData.editorHide = true;
  return points;
}

/** Replace only the low-detail batches. The GLB owns all transforms, the stand,
 * star, baubles, and light channels, including in the room editor. */
export function dressEvergreen(root: THREE.Group) {
  const { wire, lights, bulbs } = stringLights();
  const remove: THREE.Mesh[] = [];
  root.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshStandardMaterial)) return;
    const material = mesh.material;
    const name = material.name;
    if (name === 'Pine deep') {
      mesh.geometry = evergreenGeometry();
      material.color.set(0xffffff);
      material.map = firSpray();
      material.vertexColors = true;
      material.side = THREE.DoubleSide;
      material.alphaTest = .3;
      material.alphaToCoverage = true;
    } else if (name === 'Pine fern' || name === 'Pine tips') {
      remove.push(mesh);
    } else if (name === 'Light strip backing') {
      mesh.geometry = wire;
      material.color.set('#58432b');
    } else if (/^TreeLights_[012]$/.test(name)) {
      const phase = Number(name.slice('TreeLights_'.length));
      mesh.geometry = lights[phase];
      material.color.set('#ffc768');
      material.emissive.set(['#ffac39', '#ffd98a', '#ffce64'][phase]);
    }
  });
  for (const mesh of remove) mesh.removeFromParent();
  root.add(glow(bulbs));
}
