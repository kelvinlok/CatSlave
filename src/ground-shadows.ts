import * as THREE from 'three';
import type { CatModel } from './cat-model';
import { FURNITURE_DEFINITIONS } from './room-layout';

// Shared ground plane. Movable items and the residents' skeletal controls
// drive one instanced pass, independent of the direction of the main light.
const capacity = 96;
export class GroundShadows {
  private readonly shape = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
  private readonly matrix = new THREE.Matrix4();
  private readonly point = new THREE.Vector3();
  readonly mesh: THREE.InstancedMesh;

  constructor() {
    const geometry = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    geometry.setAttribute('shade', this.shape.setUsage(THREE.DynamicDrawUsage));
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false,
      vertexShader: `
        attribute vec2 shade;
        varying vec2 vPosition;
        varying vec2 vShade;
        void main(){
          vPosition = position.xz;
          vShade = shade;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec2 vPosition;
        varying vec2 vShade;
        void main(){
          vec2 q = vPosition * vPosition;
          float d2 = mix(q.x + q.y, sqrt(dot(q,q)), vShade.y);
          float falloff = (1. - smoothstep(.08, .96, d2)) * exp(-2.1 * d2);
          gl_FragColor = vec4(.048, .027, .019, vShade.x * falloff);
        }`,
    });
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.name = 'Floor | soft contact shadows';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => {};
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.renderOrder = -1;
  }

  private patch(x: number, z: number, rx: number, rz: number, angle: number, opacity: number, box = 0) {
    if (opacity <= .005 || this.mesh.count >= capacity) return;
    const c = Math.cos(angle), s = Math.sin(angle);
    this.matrix.set(c * rx, 0, s * rz, x, 0, 1, 0, .006, -s * rx, 0, c * rz, z, 0, 0, 0, 1);
    this.mesh.setMatrixAt(this.mesh.count, this.matrix);
    this.shape.setXY(this.mesh.count++, opacity, box);
  }

  begin(furniture?: Map<string, THREE.Group>) {
    this.mesh.count = 0;
    if (!furniture) return;
    for (const { id, footprints } of FURNITURE_DEFINITIONS) {
      const root = furniture.get(id);
      // A seasonal decoration can be switched off inside a placed wrapper.
      if (!root?.visible || (root.children.length === 1 && !root.children[0].visible)) continue;
      const yaw = root.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw);
      const legged = id.startsWith('table') || id === 'pod';
      for (const bounds of footprints) {
        const dx = (bounds.maxX + bounds.minX) * .5, dz = (bounds.maxZ + bounds.minZ) * .5;
        const x = root.position.x + dx * c + dz * s, z = root.position.z - dx * s + dz * c;
        const rx = (bounds.maxX - bounds.minX) * .5, rz = (bounds.maxZ - bounds.minZ) * .5;
        const box = id.startsWith('bed') || legged || id === 'christmas-tree' ? 0 : 1;
        this.patch(x, z, rx * 1.5 + .32, rz * 1.5 + .32, yaw, legged ? .29 : .52, box);
        if (!legged) this.patch(x, z, rx * 1.15 + .18, rz * 1.15 + .18, yaw, .72, box);
      }
    }
  }

  cat(model: CatModel) {
    const root = model.root, p = root.position, scale = root.scale.x;
    if (!root.visible || p.y > .94) return;
    const air = THREE.MathUtils.clamp((p.y - .035) / .9, 0, 1);
    this.patch(p.x, p.z, scale * (1 + air), scale * (1.7 + air), root.rotation.y, .55 * (1 - air));
    if (air > .17) return;
    for (const paw of model.paws) {
      const foot = paw.getWorldPosition(this.point);
      const lift = THREE.MathUtils.smoothstep(foot.y / scale, .095, .36);
      this.patch(foot.x, foot.z, (.32 + lift * .2) * scale, (.38 + lift * .2) * scale, root.rotation.y, .75 * (1 - lift));
    }
  }

  finish(bowls: Map<number, THREE.Group>) {
    for (const { position, visible } of bowls.values()) {
      if (visible) this.patch(position.x, position.z, .46, .42, 0, .58);
    }
    this.mesh.instanceMatrix.needsUpdate = this.shape.needsUpdate = true;
  }
}
