import * as THREE from 'three';

// Light coordinates for the glazed wing in scripts/lounge-window-exterior.py.
// Project the actual mullions once, instead of tracing the window per pixel.
const size = 256;
const daylightPosition = new THREE.Vector3(27, 10.6, 11.5);
const eveningPosition = new THREE.Vector3(8, 22, 8);
const soft = THREE.MathUtils.smoothstep;

function aperture(y: number, z: number) {
  const pane = soft(y, 1.25, 1.69) * (1 - soft(y, 4.64, 5.09))
    * soft(z, -2.62, -2.14) * (1 - soft(z, 7.15, 7.67));
  const uprights = Math.min(Math.abs(z - .02), Math.abs(z - 2.5), Math.abs(z - 4.98));
  const cross = Math.min(uprights, Math.abs(y - 3.05));
  return pane * (.31 + .69 * soft(cross, .005, .18));
}

let projection: Uint8Array | undefined;
function windowProjection(light: THREE.SpotLight) {
  if (projection) return projection;
  light.updateMatrixWorld(); light.target.updateMatrixWorld();
  light.shadow.updateMatrices(light);
  const camera = light.shadow.camera;
  const texels = new Uint8Array(size * size);
  const p = light.position, ray = new THREE.Vector3();
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    ray.set((x + .5) / size * 2 - 1, (y + .5) / size * 2 - 1, 0).unproject(camera).sub(p);
    const glass = (9.33 - p.x) / ray.x, partition = (5 - p.x) / ray.x;
    const sun = aperture(p.y + ray.y * glass, p.z + ray.z * glass);
    // The recess to the left of the opening screens the far corner of the lounge.
    const opening = soft(p.z + ray.z * partition, -1.55, -.75);
    texels[y * size + x] = Math.round(255 * sun * opening);
  }
  projection = texels;
  return texels;
}

/** One shadow map for the window key and its softer after-dark indoor replacement. */
export class WindowLight {
  readonly light = new THREE.SpotLight(0xffffff, 1, 0, .48, .38, 0);
  private readonly mask: Uint8Array;
  private readonly pixels = new Uint8Array(size * size * 4);
  private readonly texture = new THREE.DataTexture(this.pixels, size, size);
  private level = -1;
  private readonly warm = new THREE.Color('#ffba80');

  constructor(scene: THREE.Scene) {
    const light = this.light;
    light.name = 'Lounge | window and evening key';
    light.position.copy(daylightPosition);
    light.target.position.set(0, .4, 0);
    light.castShadow = true;
    light.shadow.mapSize.set(1536, 1536);
    light.shadow.camera.near = 9;
    light.shadow.camera.far = 52;
    light.shadow.normalBias = .013;
    light.shadow.bias = -.00015;
    this.mask = windowProjection(light);
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.name = 'Sunroom | soft glazing projection';
    light.map = this.texture;
    scene.add(light, light.target);
  }

  update(daylight: number, twilight: number) {
    const level = Math.round(daylight * 120);
    const light = this.light;
    light.position.copy(eveningPosition).lerp(daylightPosition, soft(daylight, 0, .42));
    light.color.set('#fff3dc').lerp(this.warm, Math.max(twilight, (1 - daylight) * .68));
    const beam = soft(daylight, .42, 1);
    const fill = THREE.MathUtils.lerp(1.25, 1.02, daylight);
    light.intensity = fill + 7.2 * beam;
    light.shadow.radius = 4.2 - 2.2 * daylight;
    if (this.level === level) return;
    this.level = level;
    // A broad component outside the panes mimics light scattered by the room.
    for (let i = 0; i < this.mask.length; i++) {
      const value = Math.round((255 * fill + this.mask[i] * 7.2 * beam) / light.intensity);
      const j = i * 4;
      this.pixels[j] = this.pixels[j + 1] = this.pixels[j + 2] = value;
      this.pixels[j + 3] = 255;
    }
    this.texture.needsUpdate = true;
  }
}
