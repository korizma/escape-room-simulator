import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { DEFAULT_OBJECT_TEMPLATES } from "../src/shared/object-catalog.js";
import type { ObjectView } from "../src/shared/protocol.js";
import { createMaterials, createObjectMesh, overlayCellSize, updateObjectMesh, updateOverlayMeshPose } from "../src/client/room-meshes.js";
import { RoomScene } from "../src/client/room-scene.js";

function object(templateId: string): ObjectView {
  const template = DEFAULT_OBJECT_TEMPLATES.find(({ id }) => id === templateId)!;
  return { id: templateId, type: template.type, appearance: structuredClone(template.appearance), position: [0, 0, 0], rotation: [0, 0, 0], canBePickedUp: template.canBePickedUp };
}

function materialsIn(mesh: THREE.Group): THREE.Material[] {
  const materials = new Set<THREE.Material>(mesh.userData.ownedMaterials ?? []);
  mesh.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
    }
  });
  return [...materials];
}

test("template dimensions resize every model axis, including furniture details", () => {
  const shared = createMaterials();
  for (const id of ["plain-prop", "wooden-cabinet", "small-metal-safe", "wooden-door", "brass-key", "puzzle-tile"]) {
    const normal = object(id);
    const resized = structuredClone(normal);
    resized.appearance!.size = resized.appearance!.size.map((axis) => axis * 2) as [number, number, number];
    const normalSize = new THREE.Box3().setFromObject(createObjectMesh(normal, shared)).getSize(new THREE.Vector3());
    const resizedSize = new THREE.Box3().setFromObject(createObjectMesh(resized, shared)).getSize(new THREE.Vector3());
    for (const axis of ["x", "y", "z"] as const) {
      assert.ok(Math.abs(resizedSize[axis] - normalSize[axis] * 2) < 1e-6, `${id} ${axis} should double`);
    }
  }
});

test("Sherlock collection builds visible emblems, clue surfaces, and movable parts", () => {
  const shared = createMaterials();
  for (const id of ["moon-tile", "anchor-tile", "crown-tile"]) {
    const mesh = createObjectMesh(object(id), shared);
    assert.ok(mesh.getObjectByName(`emblem-${id.split("-")[0]}`), `${id} has its visible emblem`);
  }
  for (const id of ["boot-evidence-tray", "london-route-board", "courier-telegraph", "courier-dispatch-box", "route-tracing-sheet"]) {
    const mesh = createObjectMesh(object(id), shared);
    const surface = mesh.getObjectByName("clue-surface");
    assert.ok(surface, `${id} exposes a clue surface`);
    assert.ok(surface!.userData.size[0] > 0 && surface!.userData.size[1] > 0);
  }
  const drawer = createObjectMesh(object("holmes-evidence-drawer"), shared);
  const slide = drawer.getObjectByName("drawer-slide")!;
  const before = slide.position.z;
  updateObjectMesh(drawer, { ...object("holmes-evidence-drawer"), open: true }, shared);
  assert.ok(slide.position.z > before);
  const box = createObjectMesh(object("courier-dispatch-box"), shared);
  const lid = box.getObjectByName("object-hinge")!;
  updateObjectMesh(box, { ...object("courier-dispatch-box"), open: true }, shared);
  assert.notEqual(lid.rotation.x, 0);
  const filledBox = createObjectMesh({ ...object("courier-dispatch-box"), puzzle: { type: "ordered-sockets", items: ["moon-tile", "anchor-tile", "crown-tile"].map((id) => ({ id, label: id })), slots: ["moon-tile", null, "crown-tile"] } }, shared);
  assert.equal(filledBox.getObjectByName("slot-filled-state")!.children.length, 2);
  const filledTiles = filledBox.getObjectByName("slot-filled-state")!;
  const [boxWidth, , boxDepth] = object("courier-dispatch-box").appearance!.size;
  for (const [index, tile] of [filledTiles.children[0]!, filledTiles.children[1]!].entries()) {
    assert.equal(tile.name, "placed-tile");
    assert.equal((tile as THREE.Group).rotation.x, 0, "tiles lie flat in their recesses");
    assert.ok(Math.abs(tile.position.x - (index === 0 ? -boxWidth * 0.27 : boxWidth * 0.27)) < 1e-8);
    const tileSize = new THREE.Box3().setFromObject(tile).getSize(new THREE.Vector3());
    assert.ok(tileSize.x < boxWidth * 0.17, "tile fits within the recess width");
    assert.ok(tileSize.z < boxDepth * 0.19, "tile fits within the recess depth");
    assert.ok(tileSize.y < 0.03, "tile remains a thin, flat piece");
    assert.ok(tile.getObjectByName("placed-tile-face"), "emblem is presented on the tile's upward-facing surface");
  }
  const boardView = { ...object("london-route-board"), puzzle: { type: "overlay-align" as const, itemId: "route-tracing-sheet", grid: [9, 7] as [number, number], sheet: [4, 4] as [number, number], pose: { x: 4, y: 1, turn: 1 }, installed: true, registrations: [] } };
  const board = createObjectMesh(boardView, shared);
  assert.ok(board.getObjectByName("installed-tracing-sheet"));
  assert.ok(board.getObjectByName("route-board-clasp"));
  const overlay = board.getObjectByName("overlay-state") as THREE.Group;
  const paper = overlay.getObjectByName("tracing-paper")!;
  const overlayBefore = overlay.position.clone();
  const [cellX, cellY] = overlayCellSize(boardView, boardView.puzzle);
  const nextPose = { x: 5, y: 2, turn: 2 };
  updateOverlayMeshPose(overlay, boardView, boardView.puzzle, nextPose);
  assert.ok(Math.abs(overlay.position.x - overlayBefore.x - cellX) < 1e-8);
  assert.ok(Math.abs(overlay.position.y - overlayBefore.y - cellY) < 1e-8);
  assert.equal(paper.rotation.z, Math.PI);
});

test("Sherlock magnifier has a horizontal glass lens, raised rim, and attached handle", () => {
  const magnifier = createObjectMesh(object("holmes-magnifier"), createMaterials());
  const rim = magnifier.getObjectByName("magnifier-rim") as THREE.Mesh;
  const lens = magnifier.getObjectByName("magnifier-lens") as THREE.Mesh;
  const handle = magnifier.getObjectByName("magnifier-handle") as THREE.Mesh;
  assert.ok(rim.geometry instanceof THREE.TorusGeometry);
  assert.ok(lens.geometry instanceof THREE.CircleGeometry);
  assert.ok(handle.geometry instanceof THREE.CylinderGeometry);
  assert.equal(rim.rotation.x, -Math.PI / 2);
  assert.equal(lens.rotation.x, -Math.PI / 2);
  assert.ok(Math.abs(rim.position.y - lens.position.y) < 0.01, "glass sits within the rim");
  assert.ok((lens.material as THREE.MeshStandardMaterial).transparent, "lens reads as glass");
  const handleAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(handle.quaternion);
  assert.ok(Math.abs(handleAxis.y) < 1e-8, "handle lies in the same horizontal plane as the lens");
  assert.ok(handle.position.distanceTo(rim.position) < 0.15, "handle meets the rim");
});

test("highlighting a custom object preserves its colors and leaves other objects unchanged", () => {
  const shared = createMaterials();
  const view = object("brass-key");
  view.appearance!.colors.body = "#a34937";
  const first = createObjectMesh(view, shared);
  const second = createObjectMesh(view, shared);
  const firstBody = first.userData.ownedMaterials[0] as THREE.MeshStandardMaterial;
  const secondBody = second.userData.ownedMaterials[0] as THREE.MeshStandardMaterial;
  const original = firstBody.color.getHex();
  assert.notEqual(firstBody, secondBody);
  (RoomScene.prototype as any).setHighlightMaterial({ mesh: first, view }, true);
  assert.notEqual(firstBody.emissive.getHex(), 0);
  assert.equal(secondBody.emissive.getHex(), 0);
  assert.equal(shared.key.emissive.getHex(), 0);
  (RoomScene.prototype as any).setHighlightMaterial({ mesh: first, view }, false);
  assert.equal(firstBody.emissive.getHex(), 0);
  assert.equal(firstBody.color.getHex(), original);
});

test("removing a model disposes owned materials once, including unused materials, and retains shared materials", () => {
  const shared = createMaterials();
  const view = object("small-metal-safe");
  view.lock = { type: "code-lock", available: true, digits: 4 };
  const mesh = createObjectMesh(view, shared);
  const counts = new Map<THREE.Material, number>();
  for (const material of materialsIn(mesh)) {
    material.addEventListener("dispose", () => counts.set(material, (counts.get(material) ?? 0) + 1));
  }
  (RoomScene.prototype as any).disposeMesh.call({ materials: shared }, mesh);
  const sharedMaterials = new Set(Object.values(shared));
  for (const material of materialsIn(mesh)) {
    assert.equal(counts.get(material) ?? 0, sharedMaterials.has(material as any) ? 0 : 1);
  }
  const prop = createObjectMesh(object("plain-prop"), shared);
  const unused = prop.userData.ownedMaterials[2] as THREE.Material;
  let unusedDisposals = 0;
  unused.addEventListener("dispose", () => { unusedDisposals += 1; });
  (RoomScene.prototype as any).disposeMesh.call({ materials: shared }, prop);
  assert.equal(unusedDisposals, 1);
});

test("custom lock mounts position and orient hardware in object coordinates, then travel with the opening hinge", () => {
  const shared = createMaterials();
  for (const id of ["wooden-cabinet", "small-metal-safe", "wooden-door"]) {
    const closed = object(id);
    closed.position = [3, 0.2, 4];
    closed.rotation = [10, 35, 5];
    closed.lock = { type: "key-lock", available: true, mount: { position: [0.19, 0.54, 0.43], rotation: [0, 0, 45] } };
    const closedMesh = createObjectMesh(closed, shared);
    closedMesh.updateMatrixWorld(true);
    const closedLock = closedMesh.getObjectByName("lock-device")!;
    const actualMount = closedMesh.worldToLocal(closedLock.getWorldPosition(new THREE.Vector3()));
    assert.ok(actualMount.distanceTo(new THREE.Vector3(...closed.lock.mount!.position)) < 1e-8, id);
    const objectRotation = closedMesh.getWorldQuaternion(new THREE.Quaternion());
    const relativeRotation = objectRotation.invert().multiply(closedLock.getWorldQuaternion(new THREE.Quaternion()));
    const expectedRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 4, "ZYX"));
    assert.ok(relativeRotation.angleTo(expectedRotation) < 1e-7, `${id} mount rotation`);
    const opened = createObjectMesh({ ...closed, open: true }, shared);
    opened.updateMatrixWorld(true);
    const openedLock = opened.getObjectByName("lock-device")!;
    assert.ok(openedLock.position.distanceTo(closedLock.position) < 1e-8, `${id} retains hinge-local mount`);
    assert.ok(openedLock.getWorldPosition(new THREE.Vector3()).distanceTo(closedLock.getWorldPosition(new THREE.Vector3())) > 0.2, `${id} hardware moves with its door`);
    assert.equal(openedLock.parent?.rotation.y !== 0, true);
  }
});
