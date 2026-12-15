import * as THREE from "three";
import { PUZZLE_PIECE_SIZE } from "../shared/protocol.js";
import type { ObjectView, RoomSize, Vec3 } from "../shared/protocol.js";
import { DOOR_SIZE, PROP_SIZE, SAFE_SIZE } from "../shared/room-geometry.js";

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
  group.add(mesh);
  return mesh;
}

export function createObjectMesh(object: ObjectView, materials: Materials) {
  const group = new THREE.Group();
  group.position.set(...object.position);
  const [x, y, z] = object.rotation.map(THREE.MathUtils.degToRad);
  // Apply the authored X, Y, then Z rotations around fixed room axes.
  group.rotation.set(x, y, z, "ZYX");
  switch (object.type) {
    case "prop":
      if (object.lock) buildContainer(group, object, materials, PROP_SIZE, materials.prop, materials.safe);
      else addBox(group, materials.prop, PROP_SIZE, [0, PROP_SIZE[1] / 2, 0]);
      break;
    case "safe":
      buildContainer(group, object, materials, SAFE_SIZE, materials.safe, materials.prop);
      break;
    case "door":
      buildDoor(group, object, materials);
      break;
    case "key":
      buildKey(group, materials);
      break;
    case "puzzle-piece":
      addBox(group, materials.key, PUZZLE_PIECE_SIZE, [0, 0, 0]);
      break;
    case "document":
      buildNote(group, materials, object.text);
      break;
    case "surface-marking":
      if (object.text) buildMarking(group, object.text);
      break;
  }
  return group;
}

function buildContainer(group: THREE.Group, object: ObjectView, materials: Materials, size: Vec3, body: THREE.Material, panel: THREE.Material) {
  const [width, height, depth] = size;
  const thickness = 0.075;
  addBox(group, body, [width, height, thickness], [0, height / 2, -depth / 2 + thickness / 2]);
  addBox(group, body, [width, thickness, depth], [0, thickness / 2, 0]);
  addBox(group, body, [width, thickness, depth], [0, height - thickness / 2, 0]);
  for (const side of [-1, 1]) {
    addBox(group, body, [thickness, height, depth], [side * (width - thickness) / 2, height / 2, 0]);
  }

  const hinge = new THREE.Group();
  hinge.position.set(-width / 2, 0, depth / 2);
  if (object.open) hinge.rotation.y = -THREE.MathUtils.degToRad(110);
  group.add(hinge);
  addBox(hinge, panel, [width - 0.035, height - 0.035, 0.06], [width / 2, height / 2, 0.012]);
  addBox(hinge, materials.paper, [0.18, 0.025, 0.04], [width * 0.73, height * 0.54, 0.06]);
  if (object.lock?.type === "code-lock") addKeypad(hinge, materials, [width * 0.34, height * 0.59, 0.05]);
  if (object.lock?.type === "item-socket") addSocket(hinge, materials, [width * 0.34, height * 0.54, 0.05], object.open);
}

function buildDoor(group: THREE.Group, object: ObjectView, materials: Materials) {
  const [width, height, depth] = DOOR_SIZE;
  addBox(group, materials.safe, [width + 0.13, height + 0.07, 0.045], [0, (height + 0.07) / 2, 0.03]);
  const hinge = new THREE.Group();
  hinge.position.set(-width / 2, 0, 0.075);
  if (object.open) hinge.rotation.y = -THREE.MathUtils.degToRad(92);
  group.add(hinge);
  addBox(hinge, materials.door, [width, height, depth / 2], [width / 2, height / 2, 0.012]);
  addBox(hinge, materials.paper, [0.12, 0.026, 0.047], [0.84, 0.99, 0.07]);
  if (object.lock?.type === "code-lock") addKeypad(hinge, materials, [0.8, 1.22, 0.055]);
  if (object.lock?.type === "item-socket") addSocket(hinge, materials, [0.8, 1.22, 0.055], object.open);
}

function addSocket(parent: THREE.Group, materials: Materials, [x, y, z]: Vec3, filled = false) {
  const [width, height, depth] = PUZZLE_PIECE_SIZE;
  addBox(parent, materials.key, [width + 0.03, height + 0.03, 0.02], [x, y, z]);
  addBox(parent, filled ? materials.key : materials.safe, [width, height, filled ? depth : 0.01], [x, y, z + 0.01]);
}

function addKeypad(parent: THREE.Group, materials: Materials, position: Vec3) {
  const keypad = new THREE.Group();
  keypad.position.set(...position);
  parent.add(keypad);
  addBox(keypad, materials.safe, [0.115, 0.157, 0.02], [0, 0, 0]);
  addBox(keypad, materials.display, [0.078, 0.018, 0.012], [0, 0.05, 0.013]);
  for (let row = 0; row < 3; row += 1) {
    for (let column = -1; column <= 1; column += 1) {
      addBox(keypad, materials.display, [0.012, 0.012, 0.009], [column * 0.024, 0.019 - row * 0.025, 0.014]);
    }
  }
}

function buildKey(group: THREE.Group, materials: Materials) {
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.069, 0.021, 8, 20), materials.key);
  ring.position.y = 0.06;
  group.add(ring);
  addBox(group, materials.key, [0.039, 0.15, 0.035], [0, -0.065, 0]);
  addBox(group, materials.key, [0.048, 0.035, 0.035], [0.022, -0.121, 0]);
}

function buildNote(group: THREE.Group, materials: Materials, text?: string) {
  addBox(group, materials.paper, [0.37, 0.26, 0.004], [0, 0, 0]);
  if (!text) return;

  const canvas = document.createElement("canvas");
  canvas.width = 1480;
  canvas.height = 1040;
  const context = canvas.getContext("2d");
  if (!context) return;
  const margin = 88;
  const width = canvas.width - margin * 2;
  const height = canvas.height - margin * 2;
  let fontSize = 96;
  let lines: string[];
  // Fit the complete clue, including explicit blank lines, onto one sheet.
  do {
    context.font = `${fontSize}px ui-monospace, "DejaVu Sans Mono", monospace`;
    lines = wrapText(context, text, width);
    if (lines.length * fontSize * 1.3 <= height && lines.every((line) => context.measureText(line).width <= width)) break;
    fontSize -= 1;
  } while (fontSize > 1);
  context.fillStyle = "#211915";
  context.textBaseline = "top";
  lines.forEach((line, index) => context.fillText(line, margin, margin + index * fontSize * 1.3));

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
  const print = new THREE.Mesh(new THREE.PlaneGeometry(0.37, 0.26), material);
  print.position.z = 0.0022;
  group.add(print);
}

function buildMarking(group: THREE.Group, text: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.font = "500 64px Georgia, serif";
  const lines = wrapText(context, text, 950);
  canvas.height = 24 + lines.length * 79;
  context.font = "500 64px Georgia, serif";
  context.fillStyle = "#f2e8d8";
  context.textAlign = "center";
  context.textBaseline = "middle";
  lines.forEach((line, index) => context.fillText(line, 512, 52 + index * 79, 950));

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
  const height = Math.min(canvas.height / 720, 1.4);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(height * canvas.width / canvas.height, height), material);
  mesh.position.z = 0.012;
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
