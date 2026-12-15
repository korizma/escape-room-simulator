import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { ObjectView, RoomSize, Vec3 } from "../shared/protocol.js";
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
    case "door":
      buildDoor(group, object, materials, local, size);
      break;
    case "key":
      buildKey(group, local, size);
      break;
    case "tile":
      buildTile(group, local, size);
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
  batchBoxes(group);
  return group;
}

/** Update movable model parts while retaining unchanged geometry and materials. */
export function updateObjectMesh(group: THREE.Group, object: ObjectView, materials: Materials) {
  const open = Boolean(object.open);
  if (group.userData.open === open) return;
  group.userData.open = open;
  const hinge = group.getObjectByName("object-hinge");
  if (hinge) hinge.rotation.y = open ? -THREE.MathUtils.degToRad(group.userData.objectModel === "door" ? 92 : 110) : 0;
  const socket = group.getObjectByName("socket-state");
  if (socket instanceof THREE.Group) {
    for (const child of [...socket.children]) {
      child.traverse((node) => { if (node instanceof THREE.Mesh) node.geometry.dispose(); });
      socket.remove(child);
    }
    addSocket(socket, materials, group.userData.objectMaterials as ObjectMaterials, open);
    batchBoxes(socket);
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

function buildTile(group: THREE.Group, materials: ObjectMaterials, [width, height, depth]: Vec3) {
  addBox(group, materials.body, [width, height, depth], [0, 0, 0]);
  addBox(group, materials.panel, [width * 0.78, height * 0.74, depth * 0.04], [0, 0, depth * 0.52]);
  const stamp = addBox(group, materials.detail, [width * 0.29, height * 0.34, depth * 0.04], [0, 0, depth * 0.55]);
  stamp.rotation.z = Math.PI / 4;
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
