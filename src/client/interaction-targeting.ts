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
  private readonly hits: THREE.Intersection[] = [];
  private readonly nearby: THREE.Object3D[] = [];
  private readonly bounds = new Map<THREE.Object3D, THREE.Box3>();
  private readonly cameraMatrix = new THREE.Matrix4();
  private readonly projectionMatrix = new THREE.Matrix4();
  private readonly cachedFeet = new THREE.Vector3();
  private cachedObjects: ObjectMeshes | undefined;
  private cachedShell: THREE.Group | undefined;
  private cachedSize = -1;
  private cached = false;
  private result: ObjectView | undefined;

  invalidate() {
    this.cached = false;
    this.bounds.clear();
  }

  private firstHit(ray: THREE.Raycaster, objects: ObjectMeshes) {
    this.hits.length = 0;
    ray.intersectObjects(this.nearby, true, this.hits);
    return objectAt(this.hits[0], objects);
  }

  find(camera: THREE.Camera, feet: THREE.Vector3, shell: THREE.Group, objects: ObjectMeshes): ObjectView | undefined {
    if (this.cached && this.cachedObjects === objects && this.cachedShell === shell &&
        this.cachedSize === objects.size && this.cameraMatrix.equals(camera.matrixWorld) &&
        this.projectionMatrix.equals(camera.projectionMatrix) && this.cachedFeet.equals(feet)) return this.result;
    if (this.cachedObjects !== objects || this.cachedShell !== shell || this.cachedSize !== objects.size) this.bounds.clear();
    this.cachedObjects = objects;
    this.cachedShell = shell;
    this.cachedSize = objects.size;
    this.cameraMatrix.copy(camera.matrixWorld);
    this.projectionMatrix.copy(camera.projectionMatrix);
    this.cachedFeet.copy(feet);
    this.result = this.findUncached(camera, feet, shell, objects);
    this.cached = true;
    return this.result;
  }

  private findUncached(camera: THREE.Camera, feet: THREE.Vector3, shell: THREE.Group, objects: ObjectMeshes): ObjectView | undefined {
    this.aim.setFromCamera(this.center, camera);
    this.nearby.length = 0;
    this.nearby.push(shell);
    for (const mesh of objects.keys()) {
      let bounds = this.bounds.get(mesh);
      if (!bounds) {
        bounds = new THREE.Box3().setFromObject(mesh);
        this.bounds.set(mesh, bounds);
      }
      // Bounds, rather than object origins, retain large nearby occluders.
      if (bounds.distanceToPoint(this.aim.ray.origin) <= INTERACTION_RANGE) this.nearby.push(mesh);
    }
    const direct = this.firstHit(this.aim, objects);
    if (direct && inRange(direct, feet) && (direct.canBePickedUp || direct.visual || direct.hasDetail || direct.type === "document" ||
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
        const visible = this.firstHit(this.sight, objects);
        if (visible === view) {
          nearest = view;
          bestAlignment = alignment;
        }
      }
    }
    return nearest;
  }
}
