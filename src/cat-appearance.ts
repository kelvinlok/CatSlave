import * as THREE from 'three';
import { setSkinSurfaceShader } from './skin-bounds';

let fibres: THREE.DataTexture | undefined;
const groomed = new WeakSet<THREE.BufferGeometry>();

/** One repeatable field of fine strands and broader tufts. Hardware mipmaps
 * average away subpixel fibres in distant views and during camera motion. */
function fibreTile() {
  if (fibres) return fibres;
  const size = 256, data = new Uint8Array(size * size);
  let seed = 743;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const noise = Float32Array.from({ length: size * 32 }, random);
  const streak = (x: number, y: number, rows: number) => {
    const i = Math.floor(y);
    return THREE.MathUtils.lerp(noise[(i % rows) * size + x], noise[((i + 1) % rows) * size + x], y - i);
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const tuft = streak(x >> 2, y / 16, 16);
    const strand = streak(x, y / 8 + tuft, 32);
    data[y * size + x] = (strand * .68 + tuft * .32) * 255;
  }
  fibres = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  fibres.wrapS = fibres.wrapT = THREE.RepeatWrapping;
  fibres.generateMipmaps = true;
  fibres.minFilter = THREE.LinearMipmapLinearFilter;
  fibres.magFilter = THREE.LinearFilter;
  fibres.needsUpdate = true;
  return fibres;
}

export function restoreCatFibres() {
  if (fibres) fibres.needsUpdate = true;
}

// Use the bind pose so the groom deforms with the skin, including at UV seams.
// The compressed long-haired model has a different origin and scale. Its eyes
// supply the same landmarks in its own coordinate system.
function coat(material: THREE.MeshStandardMaterial, face: THREE.Vector4) {
  setSkinSurfaceShader(material, 'cat-coat', shader => {
    shader.uniforms.catFace = { value: face };
    shader.uniforms.catFibres = { value: fibreTile() };
    shader.vertexShader = 'uniform vec4 catFace; varying vec3 vCoat; varying vec3 vBlend;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vCoat = (position - catFace.xyz) * catFace.w;
        vBlend = normal * normal;
      `);
    shader.fragmentShader = 'uniform sampler2D catFibres; varying vec3 vCoat; varying vec3 vBlend;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec3 p = vCoat;
        float head = smoothstep(-.45,-.2,p.z) * smoothstep(-.4,-.18,p.y);
        // The forehead parts near the bridge. Hair sweeps out over the cheeks,
        // down the legs and back along the sides of the body.
        float wave = .003 * sin(51. * p.x + 22. * p.y + 32. * p.z);
        vec2 front = vec2(p.x * (1. + head * clamp(2.5 * p.y,-.47,.65)) + wave, p.y);
        vec2 side = vec2(p.z - .7 * clamp(p.y,-.56,.15) + wave, p.y);
        vec2 top = vec2(p.x + wave, p.z);
        float grain = dot(vBlend, vec3(texture2D(catFibres, side * 1.45).r,
          texture2D(catFibres, top * 1.45).r, texture2D(catFibres, front * 1.45).r)) - .5;
        // Soft contact in the eye socket and under the chin.
        float socket = length(vec3(abs(p.x)-.166,p.y,p.z*.6));
        float shade = .5 + .5 * smoothstep(.055,.118,socket);
        shade *= .68 + .32 * smoothstep(.08,.26,length(vec3(p.x,p.y+.28,p.z+.17)));
        shade *= .61 + .39 * smoothstep(.015,.076,length(p - vec3(0.,-.12,.12)));
        diffuseColor.rgb *= shade * (1. + grain * .86);
      `)
      .replace('#include <opaque_fragment>', `
        float grazing = 1. - saturate(dot(geometryNormal, geometryViewDir));
        outgoingLight += grazing * grazing * (.55 * totalDiffuse + .075 * sqrt(diffuseColor.rgb));
        #include <opaque_fragment>
      `);
  });
}

function eyeCoordinates(geometry: THREE.BufferGeometry) {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const centre = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  if (!size.x || !size.y || !centre.x) return;
  if (geometry.hasAttribute('irisPlane')) return centre;
  const position = geometry.getAttribute('position');
  const xy = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    xy[i * 2] = (position.getX(i) - centre.x) * 2 / size.x;
    xy[i * 2 + 1] = (position.getY(i) - centre.y) * 2 / size.y;
  }
  geometry.setAttribute('irisPlane', new THREE.BufferAttribute(xy, 2));
  return centre;
}

function cornea(material: THREE.MeshPhysicalMaterial) {
  material.clearcoat = .68;
  material.clearcoatRoughness = .16;
  setSkinSurfaceShader(material, 'cat-cornea', shader => {
    shader.uniforms.catFibres = { value: fibreTile() };
    // The pupil and iris are separate surfaces in one mesh. A continuous
    // optical normal makes a reflection glide smoothly across their seam.
    shader.vertexShader = 'attribute vec2 irisPlane; varying vec2 vIris;\n' +
      shader.vertexShader.replace('#include <beginnormal_vertex>', `
        #include <beginnormal_vertex>
        vIris = irisPlane;
        objectNormal = vec3(irisPlane * .82, sqrt(max(.01, 1. - .67 * dot(irisPlane,irisPlane))));
      `);
    shader.fragmentShader = 'uniform sampler2D catFibres; varying vec2 vIris;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        float r = length(vIris);
        float a = atan(vIris.y,vIris.x + .00001);
        float rays = texture2D(catFibres,vec2(a / PI2 + .004 * sin(r*18.),r * .16)).r - .5;
        float limbus = 1. - .9 * smoothstep(.74,.96,r);
        float lid = 1. - .87 * smoothstep(-.3,.76,vIris.y);
        diffuseColor.rgb *= limbus * lid * (.94 + rays * 1.45 + .48 * max(0.,-vIris.y));
      `)
      .replace('#include <opaque_fragment>', `
        vec3 reflection = reflect(-geometryViewDir, geometryNormal);
        vec2 pane = reflection.xy - vec2(-.33,.44);
        float highlight = 1. - smoothstep(.08,.205,length(pane * vec2(1.15,.9)));
        float fill = 1. - smoothstep(.015,.095,length(reflection.xy - vec2(.48,.25)));
        vec3 glint = vec3(1.,.965,.88) * highlight * 1.9 + vec3(.54,.73,1.) * fill;
        glint += vec3(.052,.076,.11) * smoothstep(.05,.8,reflection.y);
        outgoingLight += glint * smoothstep(.0,.5,reflection.z);
        #include <opaque_fragment>
      `);
  });
}

function leather(material: THREE.MeshStandardMaterial) {
  material.roughness = .36;
  setSkinSurfaceShader(material, 'cat-leather', shader => {
    shader.uniforms.catFibres = { value: fibreTile() };
    shader.vertexShader = 'varying vec2 vLeather;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vLeather = mat2(3.,4.,-4.,3.) * position.xy;
      `);
    shader.fragmentShader = 'uniform sampler2D catFibres; varying vec2 vLeather;\n' +
      shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        float pores = texture2D(catFibres,vLeather).r + texture2D(catFibres,vLeather.yx * 1.8).r - 1.;
        roughnessFactor += .18 * pores;
        diffuseColor.rgb *= .78 + .32 * pores;
      `);
  });
}

/** In the short-haired exports, each tapered ribbon has a quad and a tip
 * triangle. Blender splits its two midpoints at the change in face normal.
 * Give the tufts more reach around the silhouette without adding vertices.
 * The long-haired groom has its own soft edge map and a different topology. */
function liftGuardHairs(geometry: THREE.BufferGeometry) {
  const attr = geometry.getAttribute('position');
  if (groomed.has(geometry) || !(attr instanceof THREE.BufferAttribute) || !(attr.array instanceof Float32Array)
    || geometry.index?.count !== attr.count / 7 * 9) return;
  groomed.add(geometry);
  const p = attr.array;
  for (let i = 0; i < p.length; i += 21) {
    if (p[i + 6] !== p[i + 9] || p[i + 12] !== p[i + 15]) continue;
    const reach = THREE.MathUtils.lerp(2.1, 1.2, THREE.MathUtils.smoothstep(p[i + 2], .64, .8));
    for (let axis = i; axis < i + 3; axis++) {
      const root = (p[axis] + p[axis + 3]) * .5;
      for (let j = axis; j < axis + 21; j += 3) p[j] = root + (p[j] - root) * reach;
    }
  }
  attr.needsUpdate = true;
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
}

/** Apply once to the shared source, before shader preparation and rig cloning. */
export function finishCatMaterials(root: THREE.Group) {
  const materials = new Set<THREE.MeshStandardMaterial>();
  const face = new THREE.Vector4();
  const eyes = new Set<THREE.MeshPhysicalMaterial>();
  root.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!(material instanceof THREE.MeshStandardMaterial)) continue;
      if (material.name.endsWith(' iris') && material instanceof THREE.MeshPhysicalMaterial) {
        const centre = eyeCoordinates(object.geometry);
        if (centre) {
          face.set(0, centre.y, centre.z, .166 / Math.abs(centre.x));
          eyes.add(material);
        }
      }
      if (material.name.endsWith('tapered guard hairs')) liftGuardHairs(object.geometry);
      materials.add(material);
    }
  });
  for (const material of eyes) cornea(material);
  for (const material of materials) {
    if (eyes.size && material.name.endsWith('short dense coat')) coat(material, face);
    // The moving highlights are now part of the cornea, so skip the two
    // protruding opaque dots while keeping their blink controls intact.
    else if (eyes.size && material.name.startsWith('Eye catchlight')) material.visible = false;
    else if (material.name.endsWith(' leather')) leather(material);
    else if (material.name.includes('tapered guard hairs')) {
      material.transparent = true;
      material.depthWrite = false;
      material.forceSinglePass = true;
      material.opacity = material.map ? .86 : .48;
    } else if (material.name.endsWith('ivory whiskers')) {
      material.transparent = true;
      material.depthWrite = false;
      material.forceSinglePass = true;
      material.opacity = .74;
    }
  }
}
