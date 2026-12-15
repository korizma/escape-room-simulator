import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { ObjectView, OverlayPose, PuzzleView, RoomSize, Vec3 } from "../shared/protocol.js";
import { getDefaultAppearance } from "../shared/object-catalog.js";
import type { ObjectAppearance } from "../shared/object-catalog.js";
import { TextTextureCache } from "./text-texture-cache.js";

export { releaseObjectTexture } from "./text-texture-cache.js";

export { DOOR_SIZE, PROP_SIZE, SAFE_SIZE } from "../shared/room-geometry.js";

const palette = {
  offWhite: 0xf2e8d8,
  espresso: 0x211915,
  walnut: 0x392b25,
  warmBrown: 0x594437,
  brass: 0xc79d58,
};

export function createMaterials() {
  return {
    floor: new THREE.MeshStandardMaterial({ color: palette.walnut }),
    wall: new THREE.MeshStandardMaterial({ color: palette.warmBrown }),
    ceiling: new THREE.MeshStandardMaterial({ color: palette.walnut }),
    prop: new THREE.MeshStandardMaterial({ color: palette.walnut }),
    safe: new THREE.MeshStandardMaterial({ color: palette.espresso }),
    door: new THREE.MeshStandardMaterial({ color: palette.walnut }),
    paper: new THREE.MeshStandardMaterial({ color: palette.offWhite }),
    highlightedPaper: new THREE.MeshStandardMaterial({ color: 0xf0d7ae, emissive: 0xe6aa61, emissiveIntensity: 0.14 }),
    display: new THREE.MeshBasicMaterial({ color: palette.offWhite }),
    key: new THREE.MeshStandardMaterial({ color: palette.brass, metalness: 0.35, roughness: 0.45 }),
    highlightedKey: new THREE.MeshStandardMaterial({ color: 0xd8ad64, metalness: 0.35, roughness: 0.45, emissive: 0xe6aa61, emissiveIntensity: 0.2 }),
  };
}

type Materials = ReturnType<typeof createMaterials>;

const textTextures = new WeakMap<Materials, TextTextureCache>();

function textureCache(materials: Materials) {
  let cache = textTextures.get(materials);
  if (!cache) {
    cache = new TextTextureCache();
    textTextures.set(materials, cache);
  }
  return cache;
}

export function disposeMaterialTextures(materials: Materials) {
  textTextures.get(materials)?.dispose();
  textTextures.delete(materials);
}

export function createRoomShell(size: RoomSize, materials: Materials) {
  const shell = new THREE.Group();
  const { width, depth, height } = size;
  const halfTurn = Math.PI;
  const quarterTurn = Math.PI / 2;
  addSurface(shell, materials.floor, width, depth, [width / 2, 0, depth / 2], [-quarterTurn, 0, 0]);
  addSurface(shell, materials.ceiling, width, depth, [width / 2, height, depth / 2], [quarterTurn, 0, 0]);
  addSurface(shell, materials.wall, width, height, [width / 2, height / 2, 0], [0, 0, 0]);
  addSurface(shell, materials.wall, width, height, [width / 2, height / 2, depth], [0, halfTurn, 0]);
  addSurface(shell, materials.wall, depth, height, [0, height / 2, depth / 2], [0, quarterTurn, 0]);
  addSurface(shell, materials.wall, depth, height, [width, height / 2, depth / 2], [0, -quarterTurn, 0]);
  return shell;
}

function addSurface(group: THREE.Group, material: THREE.Material, width: number, height: number, position: Vec3, rotation: Vec3) {
  const geometry = new THREE.PlaneGeometry(width, height);
  scaleUvs(geometry, 0, 4, width, height);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...position);
  mesh.rotation.set(...rotation);
  group.add(mesh);
}

function scaleUvs(geometry: THREE.BufferGeometry, start: number, count: number, width: number, height: number) {
  const uvs = geometry.getAttribute("uv");
  for (let index = start; index < start + count; index += 1) {
    uvs.setXY(index, uvs.getX(index) * width, uvs.getY(index) * height);
  }
}

function addBox(group: THREE.Group, material: THREE.Material, size: Vec3, position: Vec3) {
  const [width, height, depth] = size;
  const geometry = new THREE.BoxGeometry(width, height, depth);
  scaleUvs(geometry, 0, 8, depth, height);
  scaleUvs(geometry, 8, 8, width, depth);
  scaleUvs(geometry, 16, 8, width, height);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...position);
  mesh.userData.batchableBox = true;
  group.add(mesh);
  return mesh;
}

/** Merge only rigid, opaque boxes under the same parent and material. */
function batchBoxes(parent: THREE.Group) {
  for (const child of parent.children) {
    if (child instanceof THREE.Group) batchBoxes(child);
  }
  const batches = new Map<THREE.Material, THREE.Mesh[]>();
  for (const child of parent.children) {
    if (!(child instanceof THREE.Mesh) || !child.userData.batchableBox || Array.isArray(child.material) || child.material.transparent) continue;
    const batch = batches.get(child.material) ?? [];
    batch.push(child);
    batches.set(child.material, batch);
  }
  for (const [material, meshes] of batches) {
    if (meshes.length < 2) continue;
    const transformed = meshes.map((mesh) => {
      mesh.updateMatrix();
      return mesh.geometry.clone().applyMatrix4(mesh.matrix);
    });
    const merged = mergeGeometries(transformed, false);
    for (const geometry of transformed) geometry.dispose();
    if (!merged) continue;
    for (const mesh of meshes) {
      parent.remove(mesh);
      mesh.geometry.dispose();
    }
    parent.add(new THREE.Mesh(merged, material));
  }
}

interface ObjectMaterials {
  body: THREE.MeshStandardMaterial;
  panel: THREE.MeshStandardMaterial;
  detail: THREE.MeshStandardMaterial;
}

function objectMaterials(appearance: ObjectAppearance): ObjectMaterials {
  const metal = appearance.model === "key" || appearance.model === "tile" || appearance.model === "safe";
  return {
    body: new THREE.MeshStandardMaterial({ color: appearance.colors.body, metalness: metal ? 0.32 : 0, roughness: metal ? 0.5 : 0.86 }),
    panel: new THREE.MeshStandardMaterial({ color: appearance.colors.panel, roughness: 0.82 }),
    detail: new THREE.MeshStandardMaterial({ color: appearance.colors.detail, metalness: 0.42, roughness: 0.45 }),
  };
}

export function createObjectMesh(object: ObjectView, materials: Materials) {
  const group = new THREE.Group();
  group.position.set(...object.position);
  const [x, y, z] = object.rotation.map(THREE.MathUtils.degToRad);
  // Apply the authored X, Y, then Z rotations around fixed room axes.
  group.rotation.set(x, y, z, "ZYX");
  const appearance = object.appearance ?? getDefaultAppearance(object.type);
  const local = objectMaterials(appearance);
  const size = appearance.size;
  switch (appearance.model) {
    case "prop":
      if (object.lock) buildContainer(group, object, materials, local, size, false);
      else {
        addBox(group, local.body, [size[0] * 0.91, size[1], size[2] * 0.91], [0, size[1] / 2, 0]);
        for (const y of [size[1] * 0.035, size[1] * 0.965]) {
          addBox(group, local.panel, [size[0], size[1] * 0.07, size[2]], [0, y, 0]);
        }
      }
      break;
    case "cabinet":
    case "safe":
      buildContainer(group, object, materials, local, size, appearance.model === "safe");
      break;
    case "dispatch-box":
      buildDispatchBox(group, object, materials, local, size);
      break;
    case "drawer":
      buildDrawer(group, object, local, size);
      break;
    case "evidence-tray":
      buildEvidenceTray(group, local, size);
      break;
    case "route-board":
      buildRouteBoard(group, local, size);
      break;
    case "telegraph":
      buildTelegraph(group, local, size);
      break;
    case "magnifier":
      buildMagnifier(group, local, size);
      break;
    case "tracing-sheet":
      buildTracingSheet(group, local, size);
      break;
    case "writing-desk":
      buildWritingDesk(group, local, size);
      break;
    case "bookshelf":
      buildBookshelf(group, local, size);
      break;
    case "fireplace":
      buildFireplace(group, local, size);
      break;
    case "door":
      buildDoor(group, object, materials, local, size);
      break;
    case "key":
      buildKey(group, local, size);
      break;
    case "tile":
      buildTile(group, local, size, appearance.emblem);
      break;
    case "note":
    case "wall-notice":
      buildNote(group, local, size, appearance.colors.detail, textureCache(materials), object.text, appearance.model === "wall-notice");
      break;
    case "marking":
      if (object.text) buildMarking(group, object.text, size, appearance.colors.body, textureCache(materials));
      break;
  }
  // Keep even unused per-object materials reachable so scene disposal releases them.
  group.userData.ownedMaterials = Object.values(local);
  group.userData.objectMaterials = local;
  group.userData.objectModel = appearance.model;
  group.userData.open = Boolean(object.open);
  updateSherlockPuzzleState(group, object, materials);
  batchBoxes(group);
  return group;
}

/** Update movable model parts while retaining unchanged geometry and materials. */
export function updateObjectMesh(group: THREE.Group, object: ObjectView, materials: Materials) {
  const open = Boolean(object.open);
  if (group.userData.open !== open) {
    group.userData.open = open;
    const hinge = group.getObjectByName("object-hinge");
    if (hinge) {
      if (group.userData.objectModel === "dispatch-box") hinge.rotation.x = open ? -THREE.MathUtils.degToRad(105) : 0;
      else hinge.rotation.y = open ? -THREE.MathUtils.degToRad(group.userData.objectModel === "door" ? 92 : 110) : 0;
    }
    const drawer = group.getObjectByName("drawer-slide");
    if (drawer) drawer.position.z = open ? group.userData.drawerOpenDistance as number : 0;
  }
  const socket = group.getObjectByName("socket-state");
  if (socket instanceof THREE.Group) {
    for (const child of [...socket.children]) {
      child.traverse((node) => { if (node instanceof THREE.Mesh) node.geometry.dispose(); });
      socket.remove(child);
    }
    addSocket(socket, materials, group.userData.objectMaterials as ObjectMaterials, open);
    batchBoxes(socket);
  }
  updateSherlockPuzzleState(group, object, materials);
}

function clearDynamicGroup(parent: THREE.Group, name: string) {
  let dynamic = parent.getObjectByName(name) as THREE.Group | undefined;
  if (!dynamic) { dynamic = new THREE.Group(); dynamic.name = name; parent.add(dynamic); }
  for (const child of [...dynamic.children]) {
    child.traverse((node) => { if (node instanceof THREE.Mesh) node.geometry.dispose(); });
    dynamic.remove(child);
  }
  return dynamic;
}

type OverlayAlign = Extract<PuzzleView, { type: "overlay-align" }>;

export function overlayCellSize(object: ObjectView, puzzle: OverlayAlign): [number, number] {
  const [w, h] = object.appearance?.size ?? [1.55, 1.15, 0.16];
  return [
    w * 0.87 * 0.8 / (puzzle.grid[0] - 1),
    h * 0.84 * (450 / 700) / (puzzle.grid[1] - 1),
  ];
}

export function updateOverlayMeshPose(overlay: THREE.Group, object: ObjectView, puzzle: OverlayAlign, pose: OverlayPose) {
  const [w, h, d] = object.appearance?.size ?? [1.55, 1.15, 0.16];
  const [cellX, cellY] = overlayCellSize(object, puzzle);
  const mapWidth = w * 0.87, mapHeight = h * 0.84;
  overlay.position.set(-mapWidth * 0.4 + pose.x * cellX,
    h / 2 + mapHeight * (0.5 - 580 / 700) + pose.y * cellY, d * 0.7);
  overlay.scale.set(cellX, cellY, 1);
  const paper = overlay.getObjectByName("tracing-paper");
  if (paper) paper.rotation.z = pose.turn * Math.PI / 2;
}

function updateSherlockPuzzleState(group: THREE.Group, object: ObjectView, shared: Materials) {
  if (group.userData.objectModel === "dispatch-box") {
    const state = clearDynamicGroup(group.getObjectByName("slot-state") as THREE.Group, "slot-filled-state");
    const puzzle = object.puzzle;
    if (puzzle?.type !== "ordered-sockets") return;
    const local = group.userData.objectMaterials as ObjectMaterials;
    const w = object.appearance?.size[0] ?? 0.75, d = object.appearance?.size[2] ?? 0.58;
    puzzle.slots.forEach((itemId, index) => {
      if (!itemId) return;
      const item = puzzle.items.find(({ id }) => id === itemId);
      const tile = new THREE.Group();
      tile.name = "placed-tile";
      tile.position.set((index - 1) * w * 0.27, 0.02, 0);
      state.add(tile);
      addBox(tile, local.body, [w * 0.15, 0.018, d * 0.16], [0, 0, 0]);
      addBox(tile, local.panel, [w * 0.13, 0.003, d * 0.14], [0, 0.0105, 0]);
      const emblem = item?.id.split("-")[0] ?? itemId.split("-")[0];
      if (["moon", "anchor", "crown"].includes(emblem)) {
        const face = new THREE.Group();
        face.name = "placed-tile-face";
        face.position.y = 0.012;
        face.rotation.x = -Math.PI / 2;
        tile.add(face);
        addEmblem(face, local.detail, emblem as "moon" | "anchor" | "crown", Math.min(w * 0.13, d * 0.14) * 0.3, 0);
      }
    });
    batchBoxes(state);
  }
  if (group.userData.objectModel === "route-board") {
    const overlay = clearDynamicGroup(group, "overlay-state");
    const puzzle = object.puzzle;
    if (puzzle?.type !== "overlay-align" || !puzzle.installed) return;
    const paper = new THREE.Group();
    paper.name = "tracing-paper";
    overlay.add(paper);
    let paperMaterial = group.userData.overlayPaperMaterial as THREE.MeshStandardMaterial | undefined;
    if (!paperMaterial) {
      paperMaterial = new THREE.MeshStandardMaterial({ color: 0xded5bd, transparent: true, opacity: 0.73, side: THREE.DoubleSide, roughness: 0.95 });
      group.userData.overlayPaperMaterial = paperMaterial;
      (group.userData.ownedMaterials as THREE.Material[]).push(paperMaterial);
    }
    const shape = new THREE.Shape();
    const width = puzzle.sheet[0] - 1, height = puzzle.sheet[1] - 1;
    shape.moveTo(-0.45, -0.45); shape.lineTo(width + 0.45, -0.45);
    shape.lineTo(width + 0.45, height + 0.45); shape.lineTo(-0.45, height + 0.45); shape.closePath();
    for (const { hole: [x, y] } of puzzle.registrations) {
      const hole = new THREE.Path(); hole.absarc(x, y, 0.18, 0, Math.PI * 2, true); shape.holes.push(hole);
    }
    for (const [x, y] of [[1, 1], [3, 1], [1, 2]]) {
      const hole = new THREE.Path(); hole.moveTo(x - 0.37, y - 0.38); hole.lineTo(x - 0.37, y + 0.38);
      hole.lineTo(x + 0.37, y + 0.38); hole.lineTo(x + 0.37, y - 0.38); hole.closePath(); shape.holes.push(hole);
    }
    const sheet = new THREE.Mesh(new THREE.ShapeGeometry(shape), paperMaterial);
    sheet.name = "installed-tracing-sheet"; paper.add(sheet);
    updateOverlayMeshPose(overlay, object, puzzle, puzzle.pose);
  }
}

function buildContainer(group: THREE.Group, object: ObjectView, shared: Materials, materials: ObjectMaterials, size: Vec3, metal: boolean) {
  const [width, height, depth] = size;
  const thickness = Math.min(width, height, depth) * 0.095;
  addBox(group, materials.body, [width, height, thickness], [0, height / 2, -depth / 2 + thickness / 2]);
  addBox(group, materials.body, [width, thickness, depth], [0, thickness / 2, 0]);
  addBox(group, materials.body, [width, thickness, depth], [0, height - thickness / 2, 0]);
  for (const side of [-1, 1]) {
    addBox(group, materials.body, [thickness, height, depth], [side * (width - thickness) / 2, height / 2, 0]);
  }

  const hinge = new THREE.Group();
  hinge.name = "object-hinge";
  hinge.position.set(-width / 2, 0, depth / 2 - thickness / 2);
  if (object.open) hinge.rotation.y = -THREE.MathUtils.degToRad(110);
  group.add(hinge);
  addBox(hinge, materials.panel, [width * 0.94, height * 0.94, thickness], [width / 2, height / 2, thickness * 0.04]);
  // Raised inset panels give the cabinet and safe distinct, readable silhouettes.
  addBox(hinge, metal ? materials.body : materials.panel, [width * 0.76, height * 0.71, thickness * 0.35], [width / 2, height / 2, thickness * 0.6]);
  for (const y of [height * 0.2, height * 0.8]) {
    addBox(hinge, materials.detail, [width * 0.045, height * 0.11, thickness * 1.2], [width * 0.06, y, 0]);
  }
  addBox(hinge, materials.detail, [width * 0.18, height * 0.028, thickness * 0.65], [width * 0.76, height * 0.5, thickness * 0.95]);
  addLock(hinge, object, shared, materials, [width * 0.36, height * 0.57, thickness * 0.9], Math.min(width / 0.8, height / 0.75));
}

function addClueSurface(parent: THREE.Group, size: [number, number], position: Vec3, horizontal = false) {
  const surface = new THREE.Group();
  surface.name = "clue-surface";
  surface.userData.size = [size[0], size[1]];
  surface.position.set(...position);
  if (horizontal) surface.rotation.x = -Math.PI / 2;
  parent.add(surface);
}

function buildDispatchBox(group: THREE.Group, object: ObjectView, shared: Materials, materials: ObjectMaterials, [w, h, d]: Vec3) {
  const baseH = h * 0.58;
  const wall = Math.min(w, h, d) * 0.06;
  addBox(group, materials.body, [w, wall, d], [0, wall / 2, 0]);
  addBox(group, materials.body, [w, baseH, wall], [0, baseH / 2, -d / 2 + wall / 2]);
  addBox(group, materials.body, [w, baseH, wall], [0, baseH / 2, d / 2 - wall / 2]);
  for (const side of [-1, 1]) addBox(group, materials.body, [wall, baseH, d], [side * (w / 2 - wall / 2), baseH / 2, 0]);
  const hinge = new THREE.Group(); hinge.name = "object-hinge";
  hinge.position.set(-w / 2, baseH, -d / 2);
  if (object.open) hinge.rotation.x = -THREE.MathUtils.degToRad(105);
  group.add(hinge);
  addBox(hinge, materials.panel, [w, h * 0.42, d], [w / 2, h * 0.21, d / 2]);
  // Three square brass-rimmed recesses are mounted on the lid and stay visible while closed.
  const socket = new THREE.Group(); socket.name = "slot-state"; socket.position.set(w / 2, h * 0.42 + 0.008, d / 2); hinge.add(socket);
  for (let i = 0; i < 3; i += 1) {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(w * 0.21, 0.012, d * 0.23), materials.detail);
    plate.position.set((i - 1) * w * 0.27, 0, 0); socket.add(plate);
    const inner = new THREE.Mesh(new THREE.BoxGeometry(w * 0.17, 0.014, d * 0.19), shared.safe);
    inner.position.set((i - 1) * w * 0.27, 0.004, 0); socket.add(inner);
  }
  addBox(hinge, materials.detail, [w * 0.34, h * 0.08, d * 0.05], [w / 2, h * 0.22, d * 0.53]);
  addBox(group, materials.detail, [w * 0.15, baseH * 0.18, wall * 0.4], [w * 0.29, baseH * 0.56, d / 2 + wall * 0.22]);
  addBox(group, materials.body, [w * 0.06, baseH * 0.24, wall * 0.62], [w * 0.29, baseH * 0.56, d / 2 + wall * 0.5]);
  addLock(hinge, object, shared, materials, [w * 0.82, h * 0.2, d * 0.55], w / 0.75);
  addClueSurface(group, [w * 0.8, h * 0.28], [0, baseH * 0.55, d * 0.515]);
}

function buildDrawer(group: THREE.Group, object: ObjectView, materials: ObjectMaterials, [w, h, d]: Vec3) {
  const wall = Math.min(w, h, d) * 0.08;
  addBox(group, materials.body, [w, h * 0.12, d], [0, h * 0.06, 0]);
  addBox(group, materials.body, [w, h * 0.08, d], [0, h * 0.96, 0]);
  addBox(group, materials.body, [w, h, wall], [0, h / 2, -d / 2 + wall / 2]);
  for (const side of [-1, 1]) addBox(group, materials.body, [wall, h, d], [side * (w / 2 - wall / 2), h / 2, 0]);
  const moving = new THREE.Group(); moving.name = "drawer-slide"; moving.position.z = object.open ? d * 0.55 : 0; group.add(moving);
  group.userData.drawerOpenDistance = d * 0.55;
  addBox(moving, materials.body, [w * 0.88, wall, d * 0.9], [0, h * 0.14, d * 0.13]);
  for (const side of [-1, 1]) addBox(moving, materials.panel, [wall, h * 0.35, d * 0.9], [side * w * 0.43, h * 0.315, d * 0.13]);
  addBox(moving, materials.panel, [w * 0.94, h * 0.48, wall], [0, h * 0.38, d * 0.58]);
  addBox(moving, materials.detail, [w * 0.22, h * 0.07, d * 0.04], [0, h * 0.38, d * 0.62]);
  addClueSurface(group, [w * 0.88, d * 0.82], [0, h, 0], true);
  group.userData.drawerOpen = Boolean(object.open);
}

function buildEvidenceTray(group: THREE.Group, materials: ObjectMaterials, [w, h, d]: Vec3) {
  addBox(group, materials.body, [w, h * 0.28, d], [0, h * 0.14, 0]);
  addBox(group, materials.panel, [w * 0.86, h * 0.05, d * 0.78], [0, h * 0.31, 0]);
  for (const x of [-1, 1]) addBox(group, materials.detail, [h * 0.38, h * 0.45, d], [x * (w / 2 - h * 0.19), h * 0.44, 0]);
  addClueSurface(group, [w * 0.82, d * 0.74], [0, h * 0.34, 0], true);
}

function buildRouteBoard(group: THREE.Group, materials: ObjectMaterials, [w, h, d]: Vec3) {
  addBox(group, materials.body, [w, h, d], [0, h / 2, 0]);
  addBox(group, materials.panel, [w * 0.9, h * 0.87, d * 0.16], [0, h / 2, d * 0.57]);
  addClueSurface(group, [w * 0.87, h * 0.84], [0, h / 2, d * 0.66]);
  addBox(group, materials.body, [w * 0.7, h * 0.045, d * 0.34], [0, h * 0.08, d * 0.62]);
  const clasp = new THREE.Mesh(new THREE.BoxGeometry(w * 0.1, h * 0.06, d * 0.18), materials.detail);
  clasp.name = "route-board-clasp";
  clasp.position.set(w * 0.28, h * 0.08, d * 0.72);
  group.add(clasp);
}

function buildTelegraph(group: THREE.Group, materials: ObjectMaterials, [w, h, d]: Vec3) {
  addBox(group, materials.body, [w, h * 0.45, d], [0, h * 0.22, 0]);
  addBox(group, materials.panel, [w * 0.78, h * 0.12, d * 0.48], [0, h * 0.48, -d * 0.12]);
  const pivot = new THREE.Mesh(new THREE.CylinderGeometry(h * 0.09, h * 0.09, h * 0.42, 14), materials.detail);
  pivot.rotation.z = Math.PI / 2; pivot.position.set(-w * 0.2, h * 0.54, d * 0.02); group.add(pivot);
  const lever = new THREE.Mesh(new THREE.BoxGeometry(w * 0.48, h * 0.055, h * 0.055), materials.detail);
  lever.position.set(w * 0.08, h * 0.68, d * 0.02); lever.rotation.z = -0.23; group.add(lever);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(h * 0.09, 12, 10), materials.body); knob.position.set(w * 0.29, h * 0.79, d * 0.02); group.add(knob);
  for (let i = 0; i < 3; i += 1) addBox(group, materials.detail, [w * 0.12, h * 0.035, d * 0.13], [(i - 1) * w * 0.17, h * 0.43, d * 0.38]);
  addClueSurface(group, [w * 0.76, d * 0.32], [0, h * 0.49, d * 0.36], true);
  addBox(group, materials.body, [w * 0.66, h * 0.06, d * 0.3], [0, h * 0.1, d * 0.43]);
}

function buildMagnifier(group: THREE.Group, materials: ObjectMaterials, [w, h, d]: Vec3) {
  const radius = Math.min(w, d) * 0.26;
  const y = h * 0.52;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, Math.min(w, d) * 0.035, 12, 32), materials.detail);
  rim.name = "magnifier-rim";
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = y;
  group.add(rim);

  const glass = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 0.84, 32),
    new THREE.MeshStandardMaterial({ color: 0xb6d0d2, transparent: true, opacity: 0.48, roughness: 0.12, metalness: 0.02, side: THREE.DoubleSide }),
  );
  glass.name = "magnifier-lens";
  glass.rotation.x = -Math.PI / 2;
  glass.position.y = y + 0.001;
  group.add(glass);

  const direction = new THREE.Vector3(1, 0, -1).normalize();
  const handleLength = Math.min(w, d) * 0.42;
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(h * 0.11, h * 0.11, handleLength, 12), materials.body);
  handle.name = "magnifier-handle";
  handle.position.set(direction.x * radius * 1.55, y, direction.z * radius * 1.55);
  handle.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
  group.add(handle);
}

function buildTracingSheet(group: THREE.Group, materials: ObjectMaterials, [w, h, d]: Vec3) {
  addBox(group, materials.panel, [w, h, d], [0, 0, 0]);
  for (const [x, y] of [[-0.42, -0.42], [0.42, -0.42], [-0.42, 0.42]]) {
    const hole = new THREE.Mesh(new THREE.CircleGeometry(Math.min(w, h) * 0.045, 16), new THREE.MeshBasicMaterial({ color: 0x463a2c }));
    hole.position.set(x * w, y * h, d * 0.56); group.add(hole);
  }
  addClueSurface(group, [w, h], [0, 0, d * 0.56]);
}

function buildWritingDesk(group: THREE.Group, materials: ObjectMaterials, [w, h, d]: Vec3) {
  addBox(group, materials.body, [w, h * 0.12, d], [0, h - h * 0.06, 0]);
  for (const x of [-1, 1]) for (const z of [-1, 1]) addBox(group, materials.body, [w * 0.055, h * 0.82, d * 0.06], [x * w * 0.43, h * 0.41, z * d * 0.42]);
  for (const x of [-1, 1]) addBox(group, materials.panel, [w * 0.32, h * 0.47, d * 0.055], [x * w * 0.31, h * 0.57, -d * 0.24]);
  for (let i = 0; i < 3; i += 1) addBox(group, materials.detail, [w * 0.16, h * 0.025, d * 0.008], [0, h * (0.66 - i * 0.1), -d * 0.47]);
}

function buildBookshelf(group: THREE.Group, materials: ObjectMaterials, [w, h, d]: Vec3) {
  addBox(group, materials.body, [w, h, d], [0, h / 2, 0]);
  for (let i = 1; i <= 4; i += 1) addBox(group, materials.panel, [w * 0.94, h * 0.035, d * 0.9], [0, i * h / 5, d * 0.03]);
  for (let shelf = 0; shelf < 5; shelf += 1) for (let i = 0; i < 5; i += 1) {
    const bw = w * (0.11 + (i % 2) * 0.025), bh = h * (0.12 + ((i + shelf) % 3) * 0.015);
    addBox(group, i % 2 ? materials.detail : materials.body, [bw, bh, d * 0.58], [-w * 0.38 + i * w * 0.18, shelf * h / 5 + bh / 2, d * 0.14]);
  }
}

function buildFireplace(group: THREE.Group, materials: ObjectMaterials, [w, h, d]: Vec3) {
  addBox(group, materials.body, [w, h, d], [0, h / 2, 0]);
  addBox(group, materials.panel, [w * 0.58, h * 0.51, d * 0.16], [0, h * 0.39, d * 0.54]);
  addBox(group, materials.body, [w * 0.46, h * 0.36, d * 0.12], [0, h * 0.35, d * 0.64]);
  addBox(group, materials.detail, [w * 1.08, h * 0.08, d * 1.12], [0, h * 0.75, 0]);
  addBox(group, materials.detail, [w * 1.1, h * 0.07, d * 1.1], [0, h * 0.04, 0]);
}

function addEmblem(group: THREE.Group, material: THREE.Material, emblem: "moon" | "anchor" | "crown", radius: number, z: number) {
  const shape = new THREE.Shape();
  if (emblem === "moon") {
    shape.absarc(0, 0, radius, -Math.PI / 2, Math.PI / 2, false);
    shape.absarc(radius * 0.43, 0, radius * 0.78, Math.PI / 2, -Math.PI / 2, true);
  } else if (emblem === "anchor") {
    shape.moveTo(-radius * 0.76, radius * 0.54); shape.lineTo(radius * 0.76, radius * 0.54);
    shape.moveTo(0, radius * 0.72); shape.lineTo(0, -radius * 0.72);
    shape.moveTo(-radius * 0.62, -radius * 0.08); shape.absarc(0, -radius * 0.02, radius * 0.72, Math.PI * 1.1, Math.PI * 1.9, false);
  } else {
    shape.moveTo(-radius * 0.78, -radius * 0.58); shape.lineTo(radius * 0.78, -radius * 0.58);
    shape.lineTo(radius * 0.78, radius * 0.5); shape.lineTo(radius * 0.25, radius * 0.1); shape.lineTo(0, radius * 0.58);
    shape.lineTo(-radius * 0.25, radius * 0.1); shape.lineTo(-radius * 0.78, radius * 0.5); shape.closePath();
  }
  if (emblem === "anchor") {
    const groupEmblem = new THREE.Group(); groupEmblem.name = "emblem-anchor";
    const rod = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.13, radius * 1.5, radius * 0.1), material); rod.position.z = z; groupEmblem.add(rod);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(radius * 1.5, radius * 0.13, radius * 0.1), material); bar.position.set(0, radius * 0.45, z); groupEmblem.add(bar);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.22, radius * 0.07, 7, 14), material); ring.position.set(0, radius * 0.87, z); groupEmblem.add(ring);
    const arc = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.57, radius * 0.08, 7, 18, Math.PI), material); arc.rotation.z = Math.PI; arc.position.set(0, -radius * 0.05, z); groupEmblem.add(arc);
    group.add(groupEmblem); return;
  }
  const emblemGroup = new THREE.Group(); emblemGroup.name = `emblem-${emblem}`;
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material); mesh.position.z = z; emblemGroup.add(mesh); group.add(emblemGroup);
}

function buildDoor(group: THREE.Group, object: ObjectView, shared: Materials, materials: ObjectMaterials, size: Vec3) {
  const [width, height, depth] = size;
  const frame = width * 0.065;
  // An open frame leaves the door's opening visible when it swings away.
  for (const side of [-1, 1]) {
    addBox(group, materials.panel, [frame, height + frame, depth], [side * (width + frame) / 2, (height + frame) / 2, 0]);
  }
  addBox(group, materials.panel, [width + frame * 2, frame, depth], [0, height + frame / 2, 0]);
  const hinge = new THREE.Group();
  hinge.name = "object-hinge";
  hinge.position.set(-width / 2, 0, 0);
  if (object.open) hinge.rotation.y = -THREE.MathUtils.degToRad(92);
  group.add(hinge);
  addBox(hinge, materials.body, [width, height, depth * 0.55], [width / 2, height / 2, 0]);
  for (const y of [height * 0.27, height * 0.73]) {
    addBox(hinge, materials.panel, [width * 0.72, height * 0.34, depth * 0.1], [width / 2, y, depth * 0.3]);
  }
  addBox(hinge, materials.detail, [width * 0.055, height * 0.13, depth * 0.16], [width * 0.84, height * 0.48, depth * 0.37]);
  addBox(hinge, materials.detail, [width * 0.15, height * 0.014, depth * 0.35], [width * 0.795, height * 0.5, depth * 0.5]);
  addLock(hinge, object, shared, materials, [width * 0.8, height * 0.6, depth * 0.43], Math.min(width, height / 2.08));
}

function addLock(parent: THREE.Group, object: ObjectView, shared: Materials, materials: ObjectMaterials, position: Vec3, scale: number) {
  if (!object.lock) return;
  const lock = new THREE.Group();
  lock.name = "lock-device";
  const mount = object.lock.mount;
  if (mount) {
    // Mounts use the closed object's coordinates; hardware belongs to its hinge.
    lock.position.fromArray(mount.position).sub(parent.position);
    const [x, y, z] = (mount.rotation ?? [0, 0, 0]).map(THREE.MathUtils.degToRad);
    lock.rotation.set(x, y, z, "ZYX");
  } else {
    lock.position.set(...position);
  }
  lock.scale.setScalar(scale);
  parent.add(lock);
  if (object.lock.type === "code-lock") addKeypad(lock, shared, materials);
  if (object.lock.type === "item-socket") {
    const socket = new THREE.Group();
    socket.name = "socket-state";
    lock.add(socket);
    addSocket(socket, shared, materials, object.open);
  }
  if (object.lock.type === "key-lock") {
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.009, 16), materials.detail);
    plate.rotation.x = Math.PI / 2;
    lock.add(plate);
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.009, 12), shared.safe);
    hole.position.set(0, 0.004, 0.005);
    lock.add(hole);
    addBox(lock, shared.safe, [0.009, 0.019, 0.002], [0, -0.007, 0.005]);
  }
}

function addSocket(parent: THREE.Group, shared: Materials, materials: ObjectMaterials, filled = false) {
  addBox(parent, materials.detail, [0.21, 0.18, 0.02], [0, 0, 0]);
  addBox(parent, filled ? materials.detail : shared.safe, [0.18, 0.15, filled ? 0.035 : 0.01], [0, 0, 0.014]);
  if (filled) addBox(parent, materials.panel, [0.065, 0.065, 0.001], [0, 0, 0.032]);
}

function addKeypad(parent: THREE.Group, shared: Materials, materials: ObjectMaterials) {
  addBox(parent, materials.detail, [0.131, 0.177, 0.015], [0, 0, 0]);
  addBox(parent, shared.safe, [0.115, 0.157, 0.02], [0, 0, 0.008]);
  addBox(parent, shared.display, [0.078, 0.018, 0.012], [0, 0.05, 0.022]);
  for (let row = 0; row < 4; row += 1) {
    for (let column = -1; column <= 1; column += 1) {
      if (row === 3 && column !== 0) continue;
      addBox(parent, shared.display, [0.012, 0.012, 0.009], [column * 0.024, 0.019 - row * 0.025, 0.023]);
    }
  }
}

function buildKey(group: THREE.Group, materials: ObjectMaterials, size: Vec3) {
  const shape = new THREE.Group();
  shape.scale.set(size[0] / 0.18, size[1] / 0.3, size[2] / 0.042);
  group.add(shape);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.069, 0.021, 8, 20), materials.body);
  ring.position.y = 0.06;
  shape.add(ring);
  addBox(shape, materials.body, [0.039, 0.15, 0.035], [0, -0.065, 0]);
  for (const y of [-0.09, -0.121]) {
    addBox(shape, materials.body, [0.048, 0.025, 0.035], [0.022, y, 0]);
  }
}

function buildTile(group: THREE.Group, materials: ObjectMaterials, [width, height, depth]: Vec3, emblem?: ObjectAppearance["emblem"]) {
  addBox(group, materials.body, [width, height, depth], [0, 0, 0]);
  addBox(group, materials.panel, [width * 0.78, height * 0.74, depth * 0.04], [0, 0, depth * 0.52]);
  if (emblem) addEmblem(group, materials.detail, emblem, Math.min(width, height) * 0.31, depth * 0.57);
  else {
    const stamp = addBox(group, materials.detail, [width * 0.29, height * 0.34, depth * 0.04], [0, 0, depth * 0.55]);
    stamp.rotation.z = Math.PI / 4;
  }
}

function buildNote(group: THREE.Group, materials: ObjectMaterials, size: Vec3, ink: string, cache: TextTextureCache, text?: string, framed = false) {
  const [width, height, depth] = size;
  const paperWidth = width * (framed ? 0.88 : 1);
  const paperHeight = height * (framed ? 0.84 : 1);
  if (framed) addBox(group, materials.panel, size, [0, 0, 0]);
  addBox(group, materials.body, [paperWidth, paperHeight, framed ? depth * 0.1 : depth], [0, 0, framed ? depth * 0.52 : 0]);
  if (!framed) {
    const foldSize = Math.min(width, height) * 0.11;
    const fold = new THREE.Shape();
    fold.moveTo(0, 0);
    fold.lineTo(foldSize, -foldSize);
    fold.lineTo(0, -foldSize);
    fold.closePath();
    const foldMaterial = materials.body.clone();
    foldMaterial.color.multiplyScalar(0.82);
    const corner = new THREE.Mesh(new THREE.ShapeGeometry(fold), foldMaterial);
    corner.position.set(width / 2 - foldSize, height / 2, depth * 0.55);
    group.add(corner);
  }
  if (!text) return;

  const texture = cache.acquire(JSON.stringify(["note", paperWidth, paperHeight, ink, text]), () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1480;
    canvas.height = Math.round(canvas.width * paperHeight / paperWidth);
    const context = canvas.getContext("2d");
    if (!context) return;
    const margin = 88;
    const availableWidth = canvas.width - margin * 2;
    const availableHeight = canvas.height - margin * 2;
    let fontSize = 96;
    let lines: string[];
    // Fit the complete clue, including explicit blank lines, onto one sheet.
    do {
      context.font = `${fontSize}px ui-monospace, "DejaVu Sans Mono", monospace`;
      lines = wrapText(context, text, availableWidth);
      if (lines.length * fontSize * 1.3 <= availableHeight && lines.every((line) => context.measureText(line).width <= availableWidth)) break;
      fontSize -= 1;
    } while (fontSize > 1);
    context.fillStyle = ink;
    context.textBaseline = "top";
    lines.forEach((line, index) => context.fillText(line, margin, margin + index * fontSize * 1.3));

    return canvas;
  });
  if (!texture) return;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
  const print = new THREE.Mesh(new THREE.PlaneGeometry(paperWidth, paperHeight), material);
  print.position.z = depth * (framed ? 0.58 : 0.55) + 0.0002;
  group.add(print);
}

function buildMarking(group: THREE.Group, text: string, [width, height, depth]: Vec3, color: string, cache: TextTextureCache) {
  const texture = cache.acquire(JSON.stringify(["marking", width, height, color, text]), () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = Math.max(1, Math.round(canvas.width * height / width));
    const context = canvas.getContext("2d");
    if (!context) return;
    let fontSize = Math.min(96, Math.floor(canvas.height * 0.8));
    let lines: string[];
    do {
      context.font = `500 ${fontSize}px Georgia, serif`;
      lines = wrapText(context, text, 950);
      if (lines.length * fontSize * 1.2 <= canvas.height - 16 && lines.every((line) => context.measureText(line).width <= 950)) break;
      fontSize -= 1;
    } while (fontSize > 1);
    context.fillStyle = color;
    context.textAlign = "center";
    context.textBaseline = "middle";
    const top = (canvas.height - (lines.length - 1) * fontSize * 1.2) / 2;
    lines.forEach((line, index) => context.fillText(line, 512, top + index * fontSize * 1.2, 950));

    return canvas;
  });
  if (!texture) return;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  mesh.position.z = depth / 2;
  group.add(mesh);
}

function wrapText(context: CanvasRenderingContext2D, text: string, maxWidth: number) {
  return text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n").flatMap((paragraph) => {
    // A grid row must stay on one line so its columns keep their meaning.
    if (paragraph.includes("|")) return [paragraph];
    const lines: string[] = [];
    let line = "";
    // Keep authored spacing (for grids and lists), and split overlong tokens.
    for (const token of paragraph.match(/\s+|\S+/g) ?? []) {
      if (line && context.measureText(line + token).width > maxWidth) {
        lines.push(line.trimEnd());
        line = "";
        if (/^\s+$/.test(token)) continue;
      }
      if (context.measureText(line + token).width <= maxWidth) {
        line += token;
        continue;
      }
      for (const character of token) {
        if (line && context.measureText(line + character).width > maxWidth) {
          lines.push(line);
          line = "";
        }
        line += character;
      }
    }
    lines.push(line);
    return lines;
  });
}

export function makeNameLabel(name: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 92;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Name labels could not be created.");
  context.font = "600 38px system-ui, sans-serif";
  const backgroundWidth = Math.min(484, context.measureText(name).width + 34);
  context.fillStyle = "#211915e6";
  context.fillRect((512 - backgroundWidth) / 2, 13, backgroundWidth, 66);
  context.fillStyle = "#f2e8d8";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(name, 256, 45, 450);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthWrite: false }));
  label.position.y = 1.91;
  label.scale.set(1.72, 0.309, 1);
  return label;
}
