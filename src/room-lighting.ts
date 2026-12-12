import * as THREE from 'three';
import layout from '../assets/lounge/layout.json';
import { WindowLight } from './window-light';

const smooth = (a: number, b: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Local wall-clock hours, independent of gameplay time and the server timezone. */
export function sampleLocalDaylight(date: Date) {
  const localHour = date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
  const daylight = smooth(6, 7.5, localHour) * (1 - smooth(17.5, 19, localHour));
  const twilight = Math.max(0, 1 - Math.abs(localHour - 6.65) / 1.05,
    1 - Math.abs(localHour - 18.35) / 1.05);
  return { localHour, daylight, twilight, night: 1 - daylight };
}

// A small CPU-backed reflection map survives WebGL restoration. Warm ceiling
// strips remain visible in glass and metal even when the exterior is dark.
let reflections: THREE.DataTexture | undefined;
function indoorReflections() {
  if (reflections) return reflections;
  const w = 256, h = 128, data = new Uint16Array(w * h * 4);
  const color = new THREE.Color(), half = THREE.DataUtils.toHalfFloat;
  const floor = new THREE.Color('#47352a'), walls = new THREE.Color('#756759');
  const ceiling = new THREE.Color('#9e9284');
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const longitude = ((x + .5) / w - .5) * 2 * Math.PI;
    const latitude = ((y + .5) / h - .5) * Math.PI;
    const east = Math.cos(longitude), south = Math.sin(longitude);
    const slope = Math.tan(latitude);
    color.copy(floor).lerp(walls, smooth(-.5, .02, slope)).lerp(ceiling, smooth(.25, 1, slope));
    // Project the rectangular cove strips onto the hemisphere. Keep the
    // specular highlights above diffuse white through PMREM filtering.
    const edge = Math.max(Math.abs(east), Math.abs(south));
    if (Math.abs(slope - edge * .7) < .025) color.setRGB(7, 5.2, 3.5);
    if (east > .76) {
      const z = south / east, height = slope / east;
      if (Math.abs(z) < .72 && height > -.08 && height < .54
          && Math.abs(height - .23) > .014 && Math.abs(z - .36 * Math.round(z / .36)) > .014) {
        color.setRGB(1.48, 1.94, 2.4).multiplyScalar(.65 + height);
      }
    }
    const i = (y * w + x) * 4;
    data[i] = half(color.r); data[i + 1] = half(color.g); data[i + 2] = half(color.b); data[i + 3] = half(1);
  }
  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.name = 'Indoor ceiling light reflections';
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace; texture.needsUpdate = true;
  return reflections = texture;
}

export class RoomLighting {
  readonly indoorLights: THREE.Light[] = [];
  readonly daylight = new THREE.DirectionalLight('#f5e5c9', 1.4);
  readonly sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  state = sampleLocalDaylight(new Date());
  private lastSecond = -Infinity;
  private boundRoom = false;
  private exterior: { material: THREE.MeshStandardMaterial; base: THREE.Color; lit: boolean }[] = [];
  private nightTop = new THREE.Color('#080e22');
  private dayTop = new THREE.Color('#6399ce');
  private nightHorizon = new THREE.Color('#233149');
  private dayHorizon = new THREE.Color('#d8e7ed');
  private sunset = new THREE.Color('#efa875');
  private pawdicureKey!: THREE.SpotLight;
  private pawdicure = false;
  private windowLight: WindowLight;
  private readonly bounce = new THREE.HemisphereLight('#fff3e6', '#ccac95', .82);
  private readonly skylight = new THREE.Color('#d4e7ff');

  constructor(private scene: THREE.Scene, private room: THREE.Group) {
    scene.environment = indoorReflections(); scene.environmentIntensity = .32;
    scene.fog = new THREE.Fog('#d8e7ed', 11, 49);
    this.windowLight = new WindowLight(scene);
    const bounce = this.bounce;
    bounce.name = 'Indoor | warm bounced ceiling light';
    this.indoorLights.push(bounce); scene.add(bounce);
    // Real local lights at the existing central track fixtures. All stay on.
    for (const z of [-5.7, -.5, 5.8]) {
      const light = new THREE.SpotLight('#ffe4c6', 24, 11, 1.04, .76, 2);
      light.name = `Indoor | track light ${z}`;
      light.position.set(0, 4.57, z - .18); light.target.position.set(0, 0, z - .7);
      if (z === 5.8) this.pawdicureKey = light;
      scene.add(light, light.target); this.indoorLights.push(light);
    }
    const wing = new THREE.PointLight('#ffebce', 24, 8, 2);
    for (const z of [-5.7, -.5, 5.8]) {
      const light = new THREE.SpotLight('#ffe3c5', 29, 10, 1.12, .76, 2);
      light.name = `Indoor | extension track light ${z}`;
      light.position.set(-5.8, 4.57, z - .18); light.target.position.set(-5.8, 0, z - .7);
      if (z === 5.8) {
        // Aim across the entire raised logo, with the lettering inside the
        // full-strength cone instead of on the fading edge of a floor beam.
        light.name = 'Indoor | entrance logo light';
        light.target.position.set(layout.mainRoom.minX + .027, 3.25, 5.9);
        light.angle = .9; light.penumbra = .3; light.intensity = 32;
      }
      this.scene.add(light, light.target); this.indoorLights.push(light);
    }
    wing.name = 'Indoor | sunroom ceiling light'; wing.position.set(7.2, 4.95, 2.5);
    scene.add(wing); this.indoorLights.push(wing);
    this.daylight.name = 'Exterior | daylight through window';
    this.daylight.target.position.set(3, 0, 2.5);
    scene.add(this.daylight, this.daylight.target);
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: this.dayTop.clone() }, horizon: { value: this.dayHorizon.clone() },
        daylight: { value: 1 }, night: { value: 0 }, sunDirection: { value: new THREE.Vector3(1, 1, 0).normalize() } },
      vertexShader: `varying vec3 vDirection;
        void main(){vDirection=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `uniform vec3 top;uniform vec3 horizon;uniform float daylight;uniform float night;
        uniform vec3 sunDirection;varying vec3 vDirection;
        float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        void main(){vec3 d=normalize(vDirection);
          vec3 c=mix(horizon,top,smoothstep(-.08,.75,d.y));
          float sun=pow(max(0.,dot(d,sunDirection)),1100.);
          c+=vec3(1.,.85,.56)*sun*daylight*2.;
          vec2 grid=vec2(atan(d.z,d.x),asin(d.y))*160.;
          float star=step(.997,hash(floor(grid)))*(1.-smoothstep(.05,.22,length(fract(grid)-.5)));
          c+=vec3(.55,.65,.85)*star*night*smoothstep(.15,.55,d.y);
          gl_FragColor=vec4(c,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(72, 32, 16), material);
    this.sky.name = 'Exterior | live local-time sky'; this.sky.renderOrder = -10; scene.add(this.sky);
    this.update();
  }

  /** Reuse the front fixture as a face light; retain it while the round is paused. */
  setPawdicure(active: boolean) {
    if (active === this.pawdicure) return;
    this.pawdicure = active;
    this.pawdicureKey.target.position.set(0, active ? 2.5 : 0, active ? .55 : 5.1);
    this.pawdicureKey.intensity = active ? 92 : 24;
    this.pawdicureKey.angle = active ? .7 : 1.04;
    this.pawdicureKey.penumbra = active ? .5 : .76;
  }

  private bindMaterials() {
    const clones = new Map<THREE.Material, THREE.Material>();
    this.room.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      const bind = (original: THREE.Material) => {
        if (!(original instanceof THREE.MeshStandardMaterial)) return original;
        if (!original.name.startsWith('Exterior |') && original.name !== 'Warm cove LED diffusers') return original;
        if (clones.has(original)) return clones.get(original)!;
        const material = original.clone(); clones.set(original, material);
        if (original.name === 'Warm cove LED diffusers') material.emissiveIntensity = 2.6;
        else {
          const lit = /^Exterior \| lit windows(?:\.\d+)?$/.test(original.name);
          this.exterior.push({ material, base: original.color.clone(), lit });
        }
        return material;
      };
      object.material = Array.isArray(object.material) ? object.material.map(bind) : bind(object.material);
    });
    this.boundRoom = true;
  }

  /** Called even while gameplay is paused; clock jumps and resume update immediately. */
  update(now = Date.now()) {
    const justLoaded = this.room.userData.loaded && !this.boundRoom;
    const second = Math.floor(now / 1000);
    if (second === this.lastSecond && !justLoaded) return;
    this.lastSecond = second;
    if (justLoaded) this.bindMaterials();
    this.state = sampleLocalDaylight(new Date(now));
    const { localHour, daylight, twilight, night } = this.state;
    this.windowLight.update(daylight, twilight);
    this.bounce.color.set('#b9c1e2').lerp(this.skylight, daylight);
    this.scene.environmentIntensity = .18 + .14 * daylight;
    const u = this.sky.material.uniforms;
    u.top.value.copy(this.nightTop).lerp(this.dayTop, daylight);
    u.horizon.value.copy(this.nightHorizon).lerp(this.dayHorizon, daylight).lerp(this.sunset, twilight * .6);
    u.daylight.value = daylight; u.night.value = night;
    const angle = (localHour - 6) / 12 * Math.PI;
    u.sunDirection.value.set(.8, Math.max(.03, Math.sin(angle)), Math.cos(angle) * .65).normalize();
    this.daylight.position.set(18, 3 + 4 * Math.max(0, Math.sin(angle)), 2.5 + Math.cos(angle) * 12);
    this.daylight.intensity = daylight * 1.15;
    this.daylight.color.set('#bfdbff').lerp(this.sunset, twilight * .6);
    (this.scene.fog as THREE.Fog).color.copy(u.horizon.value);
    for (const { material, base, lit } of this.exterior) {
      material.color.copy(base).multiplyScalar(.18 + daylight * .82);
      if (lit) { material.emissive.set('#ffe2ba'); material.emissiveIntensity = night * 2.4; }
    }
  }
}
