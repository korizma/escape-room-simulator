import * as THREE from "three";
import { INTERACTION_RANGE } from "../shared/protocol.js";
import type { ObjectType, ObjectView, Vec3 } from "../shared/protocol.js";

const AIM_ALIGNMENT = Math.cos(THREE.MathUtils.degToRad(4.5));
const aimPoints: Partial<Record<ObjectType, Vec3[]>> = {
  document: [
    [0, 0, 0], [-0.16, 0, 0], [0.16, 0, 0], [0, -0.1, 0], [0, 0.1, 0],
    [-0.15, -0.095, 0], [-0.15, 0.095, 0], [0.15, -0.095, 0], [0.15, 0.095, 0],
  ],
  key: [[0, -0.065, 0], [-0.069, 0.06, 0], [0.069, 0.06, 0], [0, 0.129, 0]],
  "puzzle-piece": [[0, 0, 0]],
};

type ObjectMeshes = ReadonlyMap<THREE.Object3D, ObjectView>;

function objectAt(hit: THREE.Intersection | undefined, objects: ObjectMeshes) {
  let mesh: THREE.Object3D | null = hit?.object ?? null;
  while (mesh) {
    const view = objects.get(mesh);
    if (view) return view;
    mesh = mesh.parent;
  }
}

function inRange(view: ObjectView, feet: THREE.Vector3) {
  const [x, y, z] = view.position;
  return Math.hypot(feet.x - x, feet.y - y, feet.z - z) <= INTERACTION_RANGE;
}

export class InteractionTargeting {
  private readonly center = new THREE.Vector2();
  private readonly aim = new THREE.Raycaster(undefined, undefined, 0, INTERACTION_RANGE);
  private readonly sight = new THREE.Raycaster(undefined, undefined, 0, INTERACTION_RANGE);
  private readonly direction = new THREE.Vector3();

  find(camera: THREE.Camera, feet: THREE.Vector3, shell: THREE.Group, objects: ObjectMeshes): ObjectView | undefined {
    const occluders = [shell, ...objects.keys()];
    this.aim.setFromCamera(this.center, camera);
    const direct = objectAt(this.aim.intersectObjects(occluders, true)[0], objects);
    if (direct && inRange(direct, feet) && (direct.canBePickedUp || direct.type === "document" ||
        direct.type === "surface-marking" || (direct.lock && !direct.open))) return direct;

    const { origin, direction } = this.aim.ray;
    let nearest: ObjectView | undefined;
    let bestAlignment = AIM_ALIGNMENT;
    for (const [mesh, view] of objects) {
      if (!view.canBePickedUp && view.type !== "document") continue;
      const points = aimPoints[view.type];
      if (!points || !inRange(view, feet)) continue;
      for (const point of points) {
        this.direction.fromArray(point).applyMatrix4(mesh.matrixWorld).sub(origin);
        const distance = this.direction.length();
        if (distance === 0 || distance > INTERACTION_RANGE) continue;
        this.direction.divideScalar(distance);
        const alignment = direction.dot(this.direction);
        if (alignment <= bestAlignment) continue;
        this.sight.set(origin, this.direction);
        const visible = objectAt(this.sight.intersectObjects(occluders, true)[0], objects);
        if (visible === view) {
          nearest = view;
          bestAlignment = alignment;
        }
      }
    }
    return nearest;
  }
}
