import * as THREE from "three";
import { INTERACTION_RANGE, PLAYER_RADIUS } from "../shared/protocol.js";
import type { ObjectView, PlayerView, RoomInfo, Vec3 } from "../shared/protocol.js";
import { createMaterials, createObjectMesh, createRoomShell, DOOR_SIZE, makeNameLabel, PROP_SIZE, SAFE_SIZE } from "./room-meshes.js";

interface SceneHandlers {
  move: (position: Vec3, yaw: number) => void;
  target: (object: ObjectView | undefined) => void;
  interact: () => void;
  pause: () => void;
}

interface RoomObject {
  view: ObjectView;
  signature: string;
  mesh: THREE.Group;
}

interface RemotePlayer {
  mesh: THREE.Group;
  position: THREE.Vector3;
  yaw: number;
}

const EYE_HEIGHT = 1.58;
const WALK_SPEED = 2.25;
const MOVE_INTERVAL = 65;
const movementKeys = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"]);

export class RoomScene {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(68, 1, 0.025, 128);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly shell: THREE.Group;
  private readonly materials = createMaterials();
  private readonly objects = new Map<string, RoomObject>();
  private readonly pickable = new Map<THREE.Object3D, ObjectView>();
  private readonly players = new Map<string, RemotePlayer>();
  private readonly ray = new THREE.Raycaster();
  private readonly crosshair = new THREE.Vector2();
  private readonly feet = new THREE.Vector3();
  private readonly lastSent = new THREE.Vector3();
  private readonly keys = new Set<string>();
  private readonly events = new AbortController();
  private yaw: number;
  private pitch = 0;
  private lastYaw: number;
  private lastSentAt = 0;
  private previousFrame = 0;
  private frameId = 0;
  private enabled = false;
  private pointerLocked = false;
  private drag: { id: number; x: number; y: number } | undefined;

  constructor(private readonly viewport: HTMLElement, private readonly room: RoomInfo, player: PlayerView, private readonly handlers: SceneHandlers) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x211915);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute("aria-label", "First-person room view");
    this.viewport.append(this.renderer.domElement);

    const light = new THREE.HemisphereLight(0xfff2db, 0xd4c2af, 2.45);
    const directional = new THREE.DirectionalLight(0xffefe2, 1.35);
    directional.position.set(-3, 7, 2);
    this.scene.add(light, directional);
    this.shell = createRoomShell(room.size, this.materials);
    this.scene.add(this.shell);
    this.feet.set(...player.position);
    this.lastSent.copy(this.feet);
    this.feet.x = this.clampSpawn(this.feet.x, room.size.width);
    this.feet.z = this.clampSpawn(this.feet.z, room.size.depth);
    this.yaw = player.yaw;
    this.lastYaw = this.yaw;
    this.ray.far = INTERACTION_RANGE;
    this.resize();
    this.updateCamera();
    this.bindInput();
    this.frameId = requestAnimationFrame(this.render);
  }

  updateObjects(views: ObjectView[]) {
    const remaining = new Set(views.map((view) => view.id));
    for (const id of this.objects.keys()) {
      if (!remaining.has(id)) this.removeObject(id);
    }
    for (const view of views) {
      const signature = JSON.stringify(view);
      if (this.objects.get(view.id)?.signature === signature) continue;
      this.removeObject(view.id);
      const mesh = createObjectMesh(view, this.materials);
      this.scene.add(mesh);
      this.pickable.set(mesh, view);
      this.objects.set(view.id, { view, signature, mesh });
    }
  }

  updatePlayers(views: PlayerView[]) {
    const remaining = new Set(views.map((view) => view.id));
    for (const id of this.players.keys()) {
      if (!remaining.has(id)) this.removePlayer(id);
    }
    for (const player of views) {
      const existing = this.players.get(player.id);
      if (existing) {
        existing.position.set(...player.position);
        existing.yaw = player.yaw;
        continue;
      }

      const mesh = new THREE.Group();
      const capsule = new THREE.Mesh(
        new THREE.CapsuleGeometry(PLAYER_RADIUS, 1.17, 6, 12),
        new THREE.MeshStandardMaterial({ color: player.color }),
      );
      capsule.position.y = 0.825;
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.052), new THREE.MeshBasicMaterial({ color: 0x211915 }));
      face.position.set(0, 1.39, PLAYER_RADIUS + 0.001);
      mesh.add(capsule, face, makeNameLabel(player.name));
      mesh.position.set(...player.position);
      mesh.rotation.y = player.yaw;
      this.scene.add(mesh);
      this.players.set(player.id, { mesh, position: mesh.position.clone(), yaw: player.yaw });
    }
  }

  enable(capture: boolean) {
    this.enabled = true;
    if (capture) this.capturePointer();
  }

  disable() {
    this.enabled = false;
    this.keys.clear();
    this.drag = undefined;
    if (document.pointerLockElement === this.renderer.domElement) document.exitPointerLock();
  }

  position(): Vec3 {
    return this.feet.toArray();
  }

  facing() {
    return this.yaw;
  }

  lookingAt() {
    this.ray.setFromCamera(this.crosshair, this.camera);
    const hits = this.ray.intersectObjects([...this.pickable.keys()], true);
    let mesh: THREE.Object3D | null = hits[0]?.object ?? null;
    while (mesh) {
      const object = this.pickable.get(mesh);
      if (object && Math.hypot(
        this.feet.x - object.position[0],
        this.feet.y - object.position[1],
        this.feet.z - object.position[2],
      ) <= INTERACTION_RANGE) return object;
      mesh = mesh.parent;
    }
    return undefined;
  }

  dispose() {
    this.disable();
    this.events.abort();
    cancelAnimationFrame(this.frameId);
    for (const id of this.objects.keys()) this.removeObject(id);
    for (const id of this.players.keys()) this.removePlayer(id);
    this.disposeMesh(this.shell);
    for (const material of Object.values(this.materials)) material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private clampSpawn(position: number, edge: number) {
    const margin = Math.min(PLAYER_RADIUS, edge / 2);
    return THREE.MathUtils.clamp(position, margin, edge - margin);
  }

  private removeObject(id: string) {
    const object = this.objects.get(id);
    if (!object) return;
    this.pickable.delete(object.mesh);
    this.objects.delete(id);
    this.disposeMesh(object.mesh);
  }

  private removePlayer(id: string) {
    const player = this.players.get(id);
    if (!player) return;
    this.players.delete(id);
    this.disposeMesh(player.mesh);
  }

  private disposeMesh(mesh: THREE.Group) {
    const shared = new Set<THREE.Material>(Object.values(this.materials));
    mesh.removeFromParent();
    mesh.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.geometry.dispose();
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
          if (shared.has(material)) continue;
          if (material instanceof THREE.MeshBasicMaterial) material.map?.dispose();
          material.dispose();
        }
      } else if (node instanceof THREE.Sprite) {
        node.material.map?.dispose();
        node.material.dispose();
      }
    });
  }

  private bindInput() {
    const canvas = this.renderer.domElement;
    const options = { signal: this.events.signal };
    window.addEventListener("resize", this.resize, options);
    window.addEventListener("blur", () => this.keys.clear(), options);
    document.addEventListener("pointerlockchange", () => {
      const wasLocked = this.pointerLocked;
      this.pointerLocked = document.pointerLockElement === canvas;
      if (this.pointerLocked) {
        this.drag = undefined;
        if (!this.enabled) document.exitPointerLock();
      }
      if (wasLocked && !this.pointerLocked && this.enabled) this.handlers.pause();
    }, options);
    document.addEventListener("mousemove", (event) => {
      if (this.enabled && this.pointerLocked) this.look(event.movementX, event.movementY);
    }, options);
    document.addEventListener("keydown", (event) => {
      if (!this.enabled || event.ctrlKey || event.metaKey || event.altKey) return;
      if (movementKeys.has(event.code)) {
        event.preventDefault();
        this.keys.add(event.code);
      } else if (event.code === "KeyE" && !event.repeat) {
        event.preventDefault();
        this.handlers.interact();
      } else if (event.code === "Escape" && !this.pointerLocked) {
        this.handlers.pause();
      }
    }, options);
    document.addEventListener("keyup", (event) => this.keys.delete(event.code), options);
    canvas.addEventListener("pointerdown", (event) => {
      if (!this.enabled || event.button !== 0) return;
      if (this.pointerLocked) {
        this.handlers.interact();
      } else {
        this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
        canvas.setPointerCapture(event.pointerId);
        this.capturePointer();
      }
    }, options);
    canvas.addEventListener("pointermove", (event) => {
      if (!this.enabled || !this.drag || this.drag.id !== event.pointerId) return;
      this.look(event.clientX - this.drag.x, event.clientY - this.drag.y);
      this.drag.x = event.clientX;
      this.drag.y = event.clientY;
    }, options);
    const stopDragging = () => { this.drag = undefined; };
    canvas.addEventListener("pointerup", stopDragging, options);
    canvas.addEventListener("lostpointercapture", stopDragging, options);
  }

  private capturePointer() {
    if (document.pointerLockElement === this.renderer.domElement) return;
    try {
      void Promise.resolve(this.renderer.domElement.requestPointerLock?.()).catch(() => undefined);
    } catch {
      // Dragging the view remains available where the browser rejects pointer lock.
    }
  }

  private look(horizontal: number, vertical: number) {
    const sensitivity = 0.0025;
    const yaw = this.yaw - horizontal * sensitivity;
    this.yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    this.pitch = THREE.MathUtils.clamp(this.pitch - vertical * sensitivity, -1.48, 1.48);
    this.updateCamera();
  }

  private resize = () => {
    const width = Math.max(1, this.viewport.clientWidth);
    const height = Math.max(1, this.viewport.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  };

  private updateCamera() {
    this.camera.position.copy(this.feet);
    this.camera.position.y += EYE_HEIGHT;
    const horizontal = Math.cos(this.pitch);
    this.camera.lookAt(
      this.camera.position.x + Math.sin(this.yaw) * horizontal,
      this.camera.position.y + Math.sin(this.pitch),
      this.camera.position.z + Math.cos(this.yaw) * horizontal,
    );
    this.camera.updateMatrixWorld();
  }

  private walk(seconds: number) {
    const forward = Number(this.keys.has("KeyW") || this.keys.has("ArrowUp")) - Number(this.keys.has("KeyS") || this.keys.has("ArrowDown"));
    const sideways = Number(this.keys.has("KeyD") || this.keys.has("ArrowRight")) - Number(this.keys.has("KeyA") || this.keys.has("ArrowLeft"));
    const distance = Math.hypot(forward, sideways);
    if (distance === 0) return;

    const step = seconds * WALK_SPEED / distance;
    const x = this.feet.x + (Math.sin(this.yaw) * forward - Math.cos(this.yaw) * sideways) * step;
    const z = this.feet.z + (Math.cos(this.yaw) * forward + Math.sin(this.yaw) * sideways) * step;
    if (this.canStandAt(x, this.feet.z)) this.feet.x = x;
    if (this.canStandAt(this.feet.x, z)) this.feet.z = z;
    this.updateCamera();
  }

  private canStandAt(x: number, z: number) {
    const xMargin = Math.min(PLAYER_RADIUS, this.room.size.width / 2);
    const zMargin = Math.min(PLAYER_RADIUS, this.room.size.depth / 2);
    if (x < xMargin || x > this.room.size.width - xMargin || z < zMargin || z > this.room.size.depth - zMargin) return false;

    for (const { view } of this.objects.values()) {
      const size = view.type === "prop" ? PROP_SIZE : view.type === "safe" ? SAFE_SIZE : view.type === "door" && !view.open ? DOOR_SIZE : undefined;
      if (!size) continue;
      const [width, height, depth] = size;
      const [objectX, objectY, objectZ] = view.position;
      if (this.feet.y >= objectY + height || this.feet.y + EYE_HEIGHT <= objectY) continue;
      const dx = x - objectX;
      const dz = z - objectZ;
      const angle = THREE.MathUtils.degToRad(view.rotation[1]);
      const localX = dx * Math.cos(angle) - dz * Math.sin(angle);
      const localZ = dx * Math.sin(angle) + dz * Math.cos(angle);
      const nearestX = Math.max(Math.abs(localX) - width / 2, 0);
      const nearestZ = Math.max(Math.abs(localZ) - depth / 2, 0);
      if (Math.hypot(nearestX, nearestZ) < PLAYER_RADIUS) return false;
    }
    return true;
  }

  private render = (time: number) => {
    const delta = this.previousFrame ? Math.min((time - this.previousFrame) / 1000, 0.05) : 0;
    this.previousFrame = time;
    if (this.enabled) {
      this.walk(delta);
      if (time - this.lastSentAt >= MOVE_INTERVAL && (!this.feet.equals(this.lastSent) || this.yaw !== this.lastYaw)) {
        this.lastSentAt = time;
        this.lastSent.copy(this.feet);
        this.lastYaw = this.yaw;
        this.handlers.move(this.position(), this.yaw);
      }
    }
    const weight = 1 - Math.exp(-delta * 15);
    for (const player of this.players.values()) {
      player.mesh.position.lerp(player.position, weight);
      const difference = player.yaw - player.mesh.rotation.y;
      player.mesh.rotation.y += Math.atan2(Math.sin(difference), Math.cos(difference)) * weight;
    }
    this.renderer.render(this.scene, this.camera);
    if (this.enabled) this.handlers.target(this.lookingAt());
    this.frameId = requestAnimationFrame(this.render);
  };
}
