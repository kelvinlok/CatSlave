import * as THREE from 'three';

// Load low-priority detail independently of the room. A failed image must
// leave the six original GLB surfaces and their UVs usable.
export function loadOakFinish() {
  const loader = new THREE.TextureLoader().setPath(`${import.meta.env.BASE_URL}textures/lounge/`);
  return Promise.all([loader.loadAsync('oak-diffuse.jpg'), loader.loadAsync('oak-normal.jpg')])
    .then(([map, normal]) => {
      for (const texture of [map, normal]) {
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.anisotropy = 4;
      }
      map.name = 'Oak | quarter cut'; map.colorSpace = THREE.SRGBColorSpace;
      normal.name = 'Oak | grain relief';
      return { map, normal };
    }).catch(() => undefined);
}

/** Reproject the Blender cube faces at constant physical scale. Each board
 * gets its own cut of one continuous photograph, including its bevel. */
export function finishOakFloor(room: THREE.Group, oak: Awaited<ReturnType<typeof loadOakFinish>>) {
  if (!oak) return;
  const point = new THREE.Vector3();
  room.updateMatrixWorld(true);
  room.traverse(object => {
    if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshStandardMaterial)) return;
    const material = object.material;
    const tone = /^Oak plank tone (\d+)/.exec(material.name);
    if (!tone) return;
    const position = object.geometry.getAttribute('position');
    const uv = new Float32Array(position.count * 2);
    const tint = [.91, 1.035, .98, 1.09, .855, 1][Number(tone[1])] ?? 1;
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld);
      const wing = point.x >= 5, extension = point.x < -5;
      const board = Math.floor((point.x + (extension ? 7.8 : wing ? -5 : 5)) * 2);
      const row = Math.floor((point.z + (wing ? 2.5 : 8) - (board % 3) * .63) / 2);
      const offset = board * .389 + row * .237;
      uv[i * 2] = point.x / 1.55 + offset;
      uv[i * 2 + 1] = -point.z / 2.35 + offset * .735;
    }
    object.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    material.map = oak.map;
    material.normalMap = oak.normal;
    material.normalScale.setScalar(.44);
    material.color.setRGB(1.05 * tint, 1.015 * tint, tint);
    material.roughness = .385;
    material.needsUpdate = true;
  });
}
