import * as THREE from "three";
import { PLAYER_RADIUS } from "../shared/protocol.js";
import type { ObjectView, OverlayPose, PlayerView, PuzzleAction, PuzzleView, RoomInfo, Vec3 } from "../shared/protocol.js";
import { InteractionTargeting } from "./interaction-targeting.js";
import { createMaterials, createObjectMesh, createRoomShell, disposeMaterialTextures, makeNameLabel, overlayCellSize, releaseObjectTexture, updateObjectMesh, updateOverlayMeshPose } from "./room-meshes.js";
import { getObjectSize, isSolidObject } from "../shared/object-catalog.js";
import { attachVisualClue } from "./visual-clues.js";
import { fitOverlayPose } from "./puzzle-panel.js";

interface SceneHandlers {
  move: (position: Vec3, yaw: number) => void;
  target: (object: ObjectView | undefined) => void;
  interact: () => void;
  dropHeldItem: () => void;
  selectInventorySlot: (index: number) => void;
  inspectHeldItem: () => void;
  journal: () => void;
  pause: () => void;
  exitPuzzleFocus: () => void;
  installPuzzleSheet: (objectId: string, itemId: string) => void;
  puzzleAction: (objectId: string, action: PuzzleAction) => void;
}

interface RoomObject {
  view: ObjectView;
  signature: string;
  visualSignature: string;
  mesh: THREE.Group;
}

interface RemotePlayer {
  mesh: THREE.Group;
  position: THREE.Vector3;
  yaw: number;
}

interface HeldItem {
  id: string;
  mesh: THREE.Group;
  signature: string;
  center: THREE.Vector3;
  size: THREE.Vector3;
  type: ObjectView["type"];
  localCenter: THREE.Vector3;
}

interface PuzzleFocus {
  objectId: string;
  yaw: number;
  pitch: number;
  fov: number;
  offset: Vec3;
}

interface CameraPose {
  yaw: number;
  pitch: number;
  fov: number;
  offset: Vec3;
}

interface CameraTransition {
  startedAt: number;
  from: CameraPose;
  to: CameraPose;
  resume: boolean;
}

interface SheetDrag {
  pointerId: number;
  start: THREE.Vector3;
  startPose: OverlayPose;
  pose: OverlayPose;
}

const EYE_HEIGHT = 1.58;
const WALK_SPEED = 2.25;
const MOVE_INTERVAL = 65;
const FOCUS_TRANSITION_MS = 360;
const movementKeys = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"]);

function visualSignature(view: ObjectView) {
  return JSON.stringify([view.type, view.template, view.appearance, view.text, view.visual,
    view.lock && [view.lock.type, view.lock.mount, view.lock.digits]]);
}

export class RoomScene {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(68, 1, 0.025, 128);
  private readonly heldScene = new THREE.Scene();
  private readonly heldCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 256);
  private readonly renderer: THREE.WebGLRenderer;
  private inspectionRenderer: THREE.WebGLRenderer | undefined;
  private readonly shell: THREE.Group;
  private readonly materials = createMaterials();
  private readonly objects = new Map<string, RoomObject>();
  private readonly pickable = new Map<THREE.Object3D, ObjectView>();
  private readonly players = new Map<string, RemotePlayer>();
  private readonly targeting = new InteractionTargeting();
  private readonly puzzleRaycaster = new THREE.Raycaster();
  private readonly puzzlePointer = new THREE.Vector2();
  private readonly puzzleHits: THREE.Intersection[] = [];
  private readonly feet = new THREE.Vector3();
  private readonly focusOffset = new THREE.Vector3();
  private readonly lastSent = new THREE.Vector3();
  private readonly keys = new Set<string>();
  private readonly events = new AbortController();
  private readonly inventoryHudObserver = new ResizeObserver(() => this.positionHeldItem());
  private readonly inspectionObserver = new ResizeObserver(() => this.resize());
  private yaw: number;
  private pitch = 0;
  private lastYaw: number;
  private lastSentAt = 0;
  private previousFrame = 0;
  private frameId = 0;
  private enabled = false;
  private dirty = true;
  private inspectionDirty = true;
  private rendering = false;
  private disposed = false;
  private pointerLocked = false;
  private highlighted: RoomObject | undefined;
  private heldItem: HeldItem | undefined;
  private inspection: HTMLElement | undefined;
  private drag: { id: number; x: number; y: number } | undefined;
  private puzzleFocus: PuzzleFocus | undefined;
  private cameraTransition: CameraTransition | undefined;
  private sheetDrag: SheetDrag | undefined;
  private focusedPose: OverlayPose | undefined;

  constructor(
    private readonly viewport: HTMLElement,
    private readonly inventoryHud: HTMLElement,
    private readonly room: RoomInfo,
    player: PlayerView,
    private readonly handlers: SceneHandlers,
  ) {
    this.renderer = this.createRenderer();
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute("aria-label", "First-person room view");
    this.viewport.append(this.renderer.domElement);

    const light = new THREE.HemisphereLight(0xfff2db, 0xd4c2af, 2.45);
    const directional = new THREE.DirectionalLight(0xffefe2, 1.35);
    directional.position.set(-3, 7, 2);
    this.scene.add(light, directional);
    this.heldScene.add(light.clone(), directional.clone());
    this.heldCamera.position.z = 128;
    this.shell = createRoomShell(room.size, this.materials);
    this.scene.add(this.shell);
    this.shell.updateMatrixWorld(true);
    this.feet.set(...player.position);
    this.lastSent.copy(this.feet);
    this.feet.x = this.clampSpawn(this.feet.x, room.size.width);
    this.feet.z = this.clampSpawn(this.feet.z, room.size.depth);
    this.yaw = player.yaw;
    this.lastYaw = this.yaw;
    this.resize();
    this.inventoryHudObserver.observe(this.inventoryHud);
    this.updateCamera();
    this.bindInput();
    this.requestRender();
  }

  updateObjects(views: ObjectView[]) {
    const remaining = new Set(views.map((view) => view.id));
    for (const id of this.objects.keys()) {
      if (!remaining.has(id)) this.removeObject(id);
    }
    for (const view of views) {
      const signature = JSON.stringify(view);
      const existing = this.objects.get(view.id);
      if (existing?.signature === signature) continue;
      const visual = visualSignature(view);
      if (existing && existing.visualSignature === visual) {
        existing.view = view;
        existing.signature = signature;
        existing.mesh.position.set(...view.position);
        const [x, y, z] = view.rotation.map(THREE.MathUtils.degToRad);
        existing.mesh.rotation.set(x, y, z, "ZYX");
        updateObjectMesh(existing.mesh, view, this.materials);
        existing.mesh.updateMatrixWorld(true);
        this.pickable.set(existing.mesh, view);
      } else {
        this.removeObject(view.id);
        const mesh = createObjectMesh(view, this.materials);
        attachVisualClue(mesh, view, () => this.requestRender());
        this.scene.add(mesh);
        mesh.updateMatrixWorld(true);
        this.pickable.set(mesh, view);
        this.objects.set(view.id, { view, signature, visualSignature: visual, mesh });
      }
      this.targeting.invalidate();
    }
    // Inventory and availability changes can alter a prompt without changing its target.
    const focusedPuzzle = this.focusedObject()?.view.puzzle;
    if (!this.sheetDrag && focusedPuzzle?.type === "overlay-align") this.focusedPose = focusedPuzzle.pose;
    this.requestRender();
  }

  setHeldItem(item: ObjectView | undefined) {
    const signature = item && JSON.stringify(item);
    if (this.heldItem?.signature === signature) return;
    if (this.heldItem) this.disposeMesh(this.heldItem.mesh);
    this.heldItem = undefined;
    this.requestRender();
    if (!item || signature === undefined) return;

    const mesh = createObjectMesh(item, this.materials);
    attachVisualClue(mesh, item, () => this.requestRender());
    mesh.position.set(0, 0, 0);
    this.poseHeldItem(mesh, item.type);
    const bounds = new THREE.Box3().setFromObject(mesh, true);
    if (bounds.isEmpty()) {
      this.disposeMesh(mesh);
      return;
    }
    const center = bounds.getCenter(new THREE.Vector3());
    this.heldItem = {
      id: item.id,
      mesh,
      signature,
      center,
      size: bounds.getSize(new THREE.Vector3()),
      type: item.type,
      localCenter: center.clone().applyQuaternion(mesh.quaternion.clone().invert()),
    };
    if (this.inspection) this.poseInspectedItem();
    this.heldScene.add(mesh);
    this.positionHeldItem();
  }

  setInspection(container?: HTMLElement) {
    if (this.inspection === container) return;
    this.inspectionObserver.disconnect();
    this.inspection = container;
    this.drag = undefined;
    if (container) {
      if (!this.inspectionRenderer) {
        this.inspectionRenderer = this.createRenderer(true);
      }
      const canvas = this.inspectionRenderer.domElement;
      this.poseInspectedItem();
      container.append(canvas);
      canvas.tabIndex = 0;
      canvas.setAttribute("aria-label", "Item model. Space or Escape to close.");
      canvas.focus();
      this.inspectionObserver.observe(container);
    } else {
      if (this.heldItem) this.poseHeldItem(this.heldItem.mesh, this.heldItem.type);
      this.inspectionRenderer?.domElement.remove();
    }
    this.resize();
  }

  updatePlayers(views: PlayerView[]) {
    this.requestRender();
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
    this.positionHeldItem();
    if (capture) this.capturePointer();
  }

  disable() {
    this.enabled = false;
    if (this.cameraTransition) this.cameraTransition.resume = false;
    this.requestRender();
    this.pointerLocked = false;
    this.keys.clear();
    this.drag = undefined;
    this.highlight(undefined);
    if (document.pointerLockElement === this.renderer.domElement) document.exitPointerLock();
  }

  focusPuzzle(objectId: string) {
    const object = this.objects.get(objectId);
    if (object?.view.puzzle?.type !== "overlay-align") return false;
    this.disable();
    object.mesh.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(object.mesh);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const direction = center.clone().sub(this.camera.position);
    direction.normalize();
    const from: CameraPose = { yaw: this.yaw, pitch: this.pitch, fov: this.camera.fov, offset: this.focusOffset.toArray() };
    const fov = 42;
    const fitDistance = Math.max(
      size.y / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2)),
      size.x / (2 * Math.max(this.camera.aspect, 0.1) * Math.tan(THREE.MathUtils.degToRad(fov) / 2)),
    ) * 1.15;
    const cameraPosition = center.clone().addScaledVector(direction, -fitDistance);
    const playerCameraPosition = this.feet.clone();
    playerCameraPosition.y += EYE_HEIGHT;
    const to: CameraPose = {
      yaw: Math.atan2(direction.x, direction.z),
      pitch: Math.asin(THREE.MathUtils.clamp(direction.y, -1, 1)),
      fov,
      offset: cameraPosition.sub(playerCameraPosition).toArray(),
    };
    this.puzzleFocus = { objectId, ...from };
    this.focusedPose = object.view.puzzle.pose;
    this.cameraTransition = { startedAt: performance.now(), from, to, resume: false };
    this.renderer.domElement.setAttribute("aria-label", "Focused route board. Drag the tracing sheet; arrow keys move it, R rotates, Enter fastens, Escape exits.");
    this.renderer.domElement.focus();
    this.requestRender();
    return true;
  }

  exitPuzzleFocus(resume = true) {
    const focus = this.puzzleFocus;
    if (!focus) return false;
    this.puzzleFocus = undefined;
    this.sheetDrag = undefined;
    this.focusedPose = undefined;
    this.renderer.domElement.setAttribute("aria-label", "First-person room view");
    this.cameraTransition = {
      startedAt: performance.now(),
      from: { yaw: this.yaw, pitch: this.pitch, fov: this.camera.fov, offset: this.focusOffset.toArray() },
      to: { yaw: focus.yaw, pitch: focus.pitch, fov: focus.fov, offset: focus.offset },
      resume,
    };
    this.requestRender();
    return true;
  }

  isPuzzleFocused() {
    return !!this.puzzleFocus;
  }

  moveFocusedSheet(x: number, y: number, turn = 0) {
    const object = this.focusedObject();
    const puzzle = object?.view.puzzle;
    if (!object || puzzle?.type !== "overlay-align" || !puzzle.installed) return false;
    const current = this.focusedPose ?? puzzle.pose;
    const pose = fitOverlayPose(puzzle, { x: current.x + x, y: current.y + y, turn: current.turn + turn });
    this.focusedPose = pose;
    this.previewOverlayPose(object, puzzle, pose);
    this.handlers.puzzleAction(object.view.id, { type: "transform", pose });
    return true;
  }

  installFocusedSheet() {
    const object = this.focusedObject();
    const puzzle = object?.view.puzzle;
    if (!object || puzzle?.type !== "overlay-align" || puzzle.installed) return false;
    this.handlers.installPuzzleSheet(object.view.id, puzzle.itemId);
    return true;
  }

  submitFocusedPuzzle() {
    const object = this.focusedObject();
    const puzzle = object?.view.puzzle;
    if (!object || puzzle?.type !== "overlay-align" || !puzzle.installed) return false;
    this.handlers.puzzleAction(object.view.id, { type: "submit" });
    return true;
  }

  resetFocusedPuzzlePreview() {
    const object = this.focusedObject();
    const puzzle = object?.view.puzzle;
    if (object && puzzle?.type === "overlay-align" && puzzle.installed) {
      this.focusedPose = puzzle.pose;
      this.previewOverlayPose(object, puzzle, puzzle.pose);
    }
  }

  private focusedObject() {
    const id = this.puzzleFocus?.objectId;
    return id ? this.objects.get(id) : undefined;
  }

  private previewOverlayPose(object: RoomObject, puzzle: Extract<PuzzleView, { type: "overlay-align" }>, pose: OverlayPose) {
    const overlay = object.mesh.getObjectByName("overlay-state");
    if (overlay instanceof THREE.Group) {
      updateOverlayMeshPose(overlay, object.view, puzzle, pose);
      this.requestRender();
    }
  }

  private focusedHit(clientX: number, clientY: number) {
    const object = this.focusedObject();
    if (!object) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.puzzlePointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.puzzleRaycaster.setFromCamera(this.puzzlePointer, this.camera);
    this.puzzleHits.length = 0;
    this.puzzleRaycaster.intersectObject(object.mesh, true, this.puzzleHits);
    return this.puzzleHits[0]?.object;
  }

  private focusedBoardPoint(clientX: number, clientY: number) {
    const object = this.focusedObject();
    const puzzle = object?.view.puzzle;
    if (!object || puzzle?.type !== "overlay-align") return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.puzzlePointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.puzzleRaycaster.setFromCamera(this.puzzlePointer, this.camera);
    const depth = object.view.appearance?.size[2] ?? 0.16;
    object.mesh.updateMatrixWorld(true);
    const point = object.mesh.localToWorld(new THREE.Vector3(0, 0, depth * 0.7));
    const normal = new THREE.Vector3(0, 0, 1).transformDirection(object.mesh.matrixWorld);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, point);
    const worldPoint = this.puzzleRaycaster.ray.intersectPlane(plane, new THREE.Vector3());
    return worldPoint ? object.mesh.worldToLocal(worldPoint) : undefined;
  }

  private movePuzzleSheet(event: PointerEvent) {
    const drag = this.sheetDrag;
    const object = this.focusedObject();
    const puzzle = object?.view.puzzle;
    if (!drag || !object || puzzle?.type !== "overlay-align") return;
    const point = this.focusedBoardPoint(event.clientX, event.clientY);
    if (!point) return;
    const [cellX, cellY] = overlayCellSize(object.view, puzzle);
    const pose = fitOverlayPose(puzzle, {
      x: drag.startPose.x + Math.round((point.x - drag.start.x) / cellX),
      y: drag.startPose.y + Math.round((point.y - drag.start.y) / cellY),
      turn: drag.startPose.turn,
    });
    drag.pose = pose;
    this.focusedPose = pose;
    this.previewOverlayPose(object, puzzle, pose);
  }

  private finishPuzzleSheetDrag(pointerId: number, commit: boolean) {
    const drag = this.sheetDrag;
    const object = this.focusedObject();
    const puzzle = object?.view.puzzle;
    if (!drag || drag.pointerId !== pointerId) return;
    this.sheetDrag = undefined;
    if (commit && object && puzzle?.type === "overlay-align" &&
        (drag.pose.x !== drag.startPose.x || drag.pose.y !== drag.startPose.y || drag.pose.turn !== drag.startPose.turn)) {
      this.handlers.puzzleAction(object.view.id, { type: "transform", pose: drag.pose });
    } else {
      this.resetFocusedPuzzlePreview();
    }
  }

  position(): Vec3 {
    return this.feet.toArray();
  }

  facing() {
    return this.yaw;
  }

  lookingAt() {
    return this.targeting.find(this.camera, this.feet, this.shell, this.pickable);
  }

  dispose() {
    this.disposed = true;
    this.disable();
    this.events.abort();
    this.inventoryHudObserver.disconnect();
    this.inspectionObserver.disconnect();
    cancelAnimationFrame(this.frameId);
    for (const id of this.objects.keys()) this.removeObject(id);
    for (const id of this.players.keys()) this.removePlayer(id);
    this.setHeldItem(undefined);
    this.disposeMesh(this.shell);
    disposeMaterialTextures(this.materials);
    for (const material of Object.values(this.materials)) material.dispose();
    this.inspectionRenderer?.dispose();
    this.inspectionRenderer?.domElement.remove();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private clampSpawn(position: number, edge: number) {
    const margin = Math.min(PLAYER_RADIUS, edge / 2);
    return THREE.MathUtils.clamp(position, margin, edge - margin);
  }

  private createRenderer(transparent = false) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: transparent });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x211915, transparent ? 0 : 1);
    renderer.autoClear = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    return renderer;
  }

  private removeObject(id: string) {
    const object = this.objects.get(id);
    if (!object) return;
    if (object === this.highlighted) this.highlight(undefined);
    this.pickable.delete(object.mesh);
    this.objects.delete(id);
    this.targeting.invalidate();
    this.disposeMesh(object.mesh);
  }

  private removePlayer(id: string) {
    const player = this.players.get(id);
    if (!player) return;
    this.players.delete(id);
    this.disposeMesh(player.mesh);
  }

  private highlight(target: ObjectView | undefined) {
    const next = target?.type === "document" || target?.type === "key" || target?.type === "puzzle-piece"
      ? this.objects.get(target.id) : undefined;
    if (this.highlighted === next) return;
    this.setHighlightMaterial(this.highlighted, false);
    this.setHighlightMaterial(next, true);
    this.highlighted = next;
    this.requestRender(false);
  }

  private setHighlightMaterial(object: RoomObject | undefined, active: boolean) {
    if (!object) return;
    object.mesh.traverse((mesh) => {
      if (!(mesh instanceof THREE.Mesh)) return;
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (!(material instanceof THREE.MeshStandardMaterial)) continue;
        // Each catalog object owns its materials, preserving its colors on highlight.
        material.emissive.setHex(active ? 0xe6aa61 : 0);
        material.emissiveIntensity = active ? 0.18 : 0;
      }
    });
  }

  private disposeMesh(mesh: THREE.Group) {
    mesh.userData.disposed = true;
    const shared = new Set<THREE.Material>(Object.values(this.materials));
    const owned = new Set<THREE.Material>(mesh.userData.ownedMaterials ?? []);
    const geometries = new Set<THREE.BufferGeometry>();
    mesh.removeFromParent();
    mesh.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        geometries.add(node.geometry);
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) owned.add(material);
      } else if (node instanceof THREE.Sprite) {
        owned.add(node.material);
      }
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of owned) {
      if (shared.has(material)) continue;
      if (material instanceof THREE.MeshBasicMaterial || material instanceof THREE.MeshStandardMaterial || material instanceof THREE.SpriteMaterial) material.map && releaseObjectTexture(material.map);
      material.dispose();
    }
  }

  private bindInput() {
    const canvas = this.renderer.domElement;
    const options = { signal: this.events.signal };
    window.addEventListener("resize", this.resize, options);
    window.addEventListener("blur", () => this.keys.clear(), options);
    document.addEventListener("visibilitychange", () => {
      cancelAnimationFrame(this.frameId);
      this.frameId = 0;
      this.previousFrame = 0;
      if (document.hidden) this.keys.clear();
      else this.requestRender();
    }, options);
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
      if (this.puzzleFocus) {
        if (event.code === "Escape" && !event.repeat) {
          event.preventDefault();
          this.handlers.exitPuzzleFocus();
        } else if (event.target === canvas && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
          const directions: Record<string, [number, number]> = {
            ArrowUp: [0, 1],
            ArrowDown: [0, -1],
            ArrowLeft: [-1, 0],
            ArrowRight: [1, 0],
          };
          const direction = directions[event.key];
          if (direction) {
            event.preventDefault();
            this.moveFocusedSheet(...direction);
          } else if (event.code === "KeyR" && !event.repeat) {
            event.preventDefault();
            this.moveFocusedSheet(0, 0, 1);
          } else if (event.code === "KeyI" && !event.repeat) {
            event.preventDefault();
            this.installFocusedSheet();
          } else if (event.code === "Enter" && !event.repeat) {
            event.preventDefault();
            this.submitFocusedPuzzle();
          }
        }
        return;
      }
      if (!this.enabled || event.ctrlKey || event.metaKey || event.altKey) return;
      if (movementKeys.has(event.code)) {
        event.preventDefault();
        this.keys.add(event.code);
        this.requestRender(false);
      } else if (event.code === "KeyE" && !event.repeat) {
        event.preventDefault();
        this.handlers.interact();
      } else if (event.code === "KeyQ" && !event.repeat) {
        event.preventDefault();
        this.handlers.dropHeldItem();
      } else if (event.code === "KeyJ" && !event.repeat) {
        event.preventDefault();
        this.handlers.journal();
      } else if (event.code === "Space" && !event.repeat) {
        if (event.target instanceof HTMLButtonElement && !this.inventoryHud.contains(event.target)) return;
        event.preventDefault();
        this.handlers.inspectHeldItem();
      } else if (/^Digit[1-9]$/.test(event.code) && !event.repeat) {
        event.preventDefault();
        this.handlers.selectInventorySlot(Number(event.code.slice(-1)) - 1);
      } else if (event.code === "Escape" && !this.pointerLocked) {
        this.handlers.pause();
      }
    }, options);
    document.addEventListener("keyup", (event) => this.keys.delete(event.code), options);
    this.bindCanvasInput(canvas);
  }

  private bindCanvasInput(canvas: HTMLCanvasElement) {
    const options = { signal: this.events.signal };
    canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      if (this.puzzleFocus) {
        this.handleFocusedPointerDown(event);
        return;
      }
      if (!this.enabled) return;
      if (this.pointerLocked) {
        this.handlers.interact();
      } else {
        this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
        canvas.setPointerCapture(event.pointerId);
        this.capturePointer();
      }
    }, options);
    canvas.addEventListener("pointermove", (event) => {
      if (this.puzzleFocus) {
        this.movePuzzleSheet(event);
        return;
      }
      if (!this.drag || this.drag.id !== event.pointerId) return;
      const horizontal = event.clientX - this.drag.x;
      const vertical = event.clientY - this.drag.y;
      if (this.enabled) this.look(horizontal, vertical);
      this.drag.x = event.clientX;
      this.drag.y = event.clientY;
    }, options);
    canvas.addEventListener("pointerup", (event) => {
      this.finishPuzzleSheetDrag(event.pointerId, true);
      this.drag = undefined;
    }, options);
    const cancelDragging = (event: PointerEvent) => {
      this.finishPuzzleSheetDrag(event.pointerId, false);
      this.drag = undefined;
    };
    canvas.addEventListener("pointercancel", cancelDragging, options);
    canvas.addEventListener("lostpointercapture", cancelDragging, options);
  }

  private handleFocusedPointerDown(event: PointerEvent) {
    const object = this.focusedObject();
    const puzzle = object?.view.puzzle;
    if (!object || puzzle?.type !== "overlay-align") return;
    const hit = this.focusedHit(event.clientX, event.clientY);
    if (!hit) return;
    event.preventDefault();
    this.renderer.domElement.focus();
    if (hit.name === "route-board-clasp") {
      this.submitFocusedPuzzle();
    } else if (puzzle.installed && hit.name === "installed-tracing-sheet") {
      const start = this.focusedBoardPoint(event.clientX, event.clientY);
      if (!start) return;
      const pose = this.focusedPose ?? puzzle.pose;
      this.sheetDrag = { pointerId: event.pointerId, start, startPose: pose, pose };
      this.renderer.domElement.setPointerCapture(event.pointerId);
    } else if (!puzzle.installed) {
      this.installFocusedSheet();
    }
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
    const roomWidth = Math.max(1, this.viewport.clientWidth);
    const roomHeight = Math.max(1, this.viewport.clientHeight);
    this.camera.aspect = roomWidth / roomHeight;
    this.camera.updateProjectionMatrix();
    this.targeting.invalidate();
    this.renderer.setSize(roomWidth, roomHeight, false);

    const container = this.inspection ?? this.viewport;
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.heldCamera.left = -width / 2;
    this.heldCamera.right = width / 2;
    this.heldCamera.top = height / 2;
    this.heldCamera.bottom = -height / 2;
    this.heldCamera.updateProjectionMatrix();
    this.positionHeldItem();
    if (this.inspection) this.inspectionRenderer?.setSize(width, height, false);
  };

  private poseHeldItem(mesh: THREE.Group, type: ObjectView["type"]) {
    mesh.rotation.set(-0.18, 0.3, type === "key" ? -1.9 : -0.12);
  }

  private poseInspectedItem() {
    this.heldItem?.mesh.rotation.set(-0.12, 0.22, 0);
  }

  private positionHeldItem() {
    this.requestRender();
    if (!this.heldItem) return;
    const { mesh, center, size, type } = this.heldItem;
    const { right, bottom } = this.heldCamera;
    const width = right * 2;
    const height = -bottom * 2;
    if (this.inspection) {
      const scale = type === "document"
        ? Math.min(width * 0.9 / size.x, height * 0.92 / size.y)
        : Math.min(420, width * 0.75, height * 0.8) / size.length();
      mesh.visible = true;
      mesh.scale.setScalar(scale);
      mesh.position.copy(this.heldItem.localCenter).applyQuaternion(mesh.quaternion).multiplyScalar(-scale);
      return;
    }
    const maxSize = type === "document"
      ? Math.min(360, width * 0.4, height * 0.5)
      : Math.min(type === "key" ? 76 : 96, width * 0.2, height * 0.15);
    const preferredScale = maxSize / Math.max(size.x, size.y, size.z);
    const rightInset = THREE.MathUtils.clamp(width * 0.07, 12, 144);
    const viewport = this.viewport.getBoundingClientRect();
    const hud = this.inventoryHud.getBoundingClientRect();
    const gap = 12;
    const modelRight = viewport.right - rightInset;
    const modelLeft = modelRight - size.x * preferredScale;
    let bottomInset = Math.min(height * 0.31, Math.max(84, height * 0.13));
    if (hud.height > 0 && modelLeft < hud.right + gap && modelRight > hud.left - gap) {
      bottomInset = Math.max(bottomInset, viewport.bottom - hud.top + gap);
    }
    const scale = Math.min(preferredScale, Math.max(0, height - bottomInset - gap) / size.y);
    mesh.visible = scale > 0;
    mesh.scale.setScalar(scale);
    mesh.position.set(right - rightInset - size.x * scale / 2, bottom + bottomInset + size.y * scale / 2, 0);
    mesh.position.addScaledVector(center, -scale);
  }

  private updateCamera() {
    this.camera.position.copy(this.feet);
    this.camera.position.y += EYE_HEIGHT;
    this.camera.position.add(this.focusOffset);
    const horizontal = Math.cos(this.pitch);
    this.camera.lookAt(
      this.camera.position.x + Math.sin(this.yaw) * horizontal,
      this.camera.position.y + Math.sin(this.pitch),
      this.camera.position.z + Math.cos(this.yaw) * horizontal,
    );
    this.camera.updateMatrixWorld();
    this.requestRender(false);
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
      if (!isSolidObject(view) || (view.type === "door" && view.open)) continue;
      const size = getObjectSize(view);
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

  private requestRender(inspection = true) {
    this.dirty = true;
    if (inspection) this.inspectionDirty = true;
    if (this.disposed || this.rendering || this.frameId || document.hidden) return;
    this.previousFrame = 0;
    this.frameId = requestAnimationFrame(this.render);
  }

  private render = (time: number) => {
    this.frameId = 0;
    if (this.disposed || document.hidden) return;
    this.rendering = true;
    const delta = this.previousFrame ? Math.min((time - this.previousFrame) / 1000, 0.05) : 0;
    this.previousFrame = time;
    if (this.cameraTransition) {
      const transition = this.cameraTransition;
      const progress = THREE.MathUtils.clamp((time - transition.startedAt) / FOCUS_TRANSITION_MS, 0, 1);
      const eased = progress * progress * (3 - 2 * progress);
      const yawDelta = Math.atan2(Math.sin(transition.to.yaw - transition.from.yaw), Math.cos(transition.to.yaw - transition.from.yaw));
      this.yaw = transition.from.yaw + yawDelta * eased;
      this.pitch = THREE.MathUtils.lerp(transition.from.pitch, transition.to.pitch, eased);
      this.camera.fov = THREE.MathUtils.lerp(transition.from.fov, transition.to.fov, eased);
      this.focusOffset.set(
        THREE.MathUtils.lerp(transition.from.offset[0], transition.to.offset[0], eased),
        THREE.MathUtils.lerp(transition.from.offset[1], transition.to.offset[1], eased),
        THREE.MathUtils.lerp(transition.from.offset[2], transition.to.offset[2], eased),
      );
      this.camera.updateProjectionMatrix();
      this.updateCamera();
      this.dirty = true;
      if (progress === 1) {
        this.cameraTransition = undefined;
        if (transition.resume) {
          this.enabled = true;
          this.positionHeldItem();
        }
      }
    }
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
    let interpolating = false;
    for (const player of this.players.values()) {
      const difference = player.yaw - player.mesh.rotation.y;
      const angle = Math.atan2(Math.sin(difference), Math.cos(difference));
      const moving = player.mesh.position.distanceToSquared(player.position) > 1e-10 || Math.abs(angle) > 1e-5;
      if (!moving) continue;
      player.mesh.position.lerp(player.position, weight);
      player.mesh.rotation.y += angle * weight;
      this.dirty = true;
      interpolating = true;
      if (player.mesh.position.distanceToSquared(player.position) <= 1e-10 && Math.abs(angle) * (1 - weight) <= 1e-5) {
        player.mesh.position.copy(player.position);
        player.mesh.rotation.y = player.yaw;
      }
    }
    if (this.enabled) {
      const target = this.lookingAt();
      this.highlight(target);
      this.handlers.target(target);
    }
    if (this.dirty) {
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      if (!this.inspection && this.enabled && this.heldItem) {
        // Keep nearby room geometry from clipping the model the player is holding.
        this.renderer.clearDepth();
        this.renderer.render(this.heldScene, this.heldCamera);
      }
      this.dirty = false;
    }
    if (this.inspectionDirty && this.inspection && this.inspectionRenderer) {
      this.inspectionRenderer.clear();
      this.inspectionRenderer.render(this.heldScene, this.heldCamera);
    }
    this.inspectionDirty = false;
    this.rendering = false;
    const pendingMove = this.enabled && (!this.feet.equals(this.lastSent) || this.yaw !== this.lastYaw);
    if (this.cameraTransition || interpolating || pendingMove || (this.enabled && this.keys.size > 0)) {
      this.frameId = requestAnimationFrame(this.render);
    }
  };
}
