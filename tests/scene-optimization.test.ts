import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { RoomScene } from "../src/client/room-scene.js";
import { InteractionTargeting } from "../src/client/interaction-targeting.js";
import type { ObjectView, PlayerView } from "../src/shared/protocol.js";

function withScene(run: (scene: RoomScene, flush: (time?: number) => void, frames: Map<number, FrameRequestCallback>, draws: number[], document: EventTarget & { hidden: boolean }) => void) {
  const globals = ["window", "document", "ResizeObserver", "requestAnimationFrame", "cancelAnimationFrame"] as const;
  const old = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  const frames = new Map<number, FrameRequestCallback>();
  const draws: number[] = [];
  let next = 0;
  const fakeDocument = Object.assign(new EventTarget(), { hidden: false, pointerLockElement: null });
  const canvas = Object.assign(new EventTarget(), { setAttribute() {}, remove() {} });
  const originalRenderer = (RoomScene.prototype as any).createRenderer;
  (RoomScene.prototype as any).createRenderer = () => ({ domElement: canvas, setSize() {}, clear() {}, clearDepth() {}, render() { draws.push(1); }, dispose() {} });
  Object.assign(globalThis, {
    window: new EventTarget(), document: fakeDocument,
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame(callback: FrameRequestCallback) { frames.set(++next, callback); return next; },
    cancelAnimationFrame(id: number) { frames.delete(id); },
  });
  const viewport = { append() {}, clientWidth: 800, clientHeight: 600, getBoundingClientRect: () => ({ right: 800, bottom: 600 }) } as unknown as HTMLElement;
  const hud = { getBoundingClientRect: () => ({ right: 500, left: 300, top: 550, height: 50 }) } as unknown as HTMLElement;
  const player: PlayerView = { id: "self", name: "Self", position: [4, 0, 4], yaw: 0, color: "#ff0000" };
  let scene: RoomScene | undefined;
  try {
    scene = new RoomScene(viewport, hud, { id: "audit", size: { width: 10, height: 3, depth: 10 } }, player, {
      move() {}, target() {}, interact() {}, dropHeldItem() {}, selectInventorySlot() {}, inspectHeldItem() {}, journal() {}, pause() {},
    });
    const flush = (time = 100) => {
      const callbacks = [...frames.values()]; frames.clear();
      for (const callback of callbacks) callback(time);
    };
    run(scene, flush, frames, draws, fakeDocument);
  } finally {
    scene?.dispose();
    (RoomScene.prototype as any).createRenderer = originalRenderer;
    globals.forEach((key, index) => {
      if (old[index]) Object.defineProperty(globalThis, key, old[index]!);
      else delete (globalThis as any)[key];
    });
  }
}

function lockedView(): ObjectView {
  return { id: "safe", type: "safe", position: [4, 0, 5], rotation: [0, 0, 0], canBePickedUp: false,
    lock: { type: "code-lock", available: false, digits: 4 }, open: false };
}

test("metadata, pose, and hinge updates retain object geometry and current targeting metadata", () => withScene((scene) => {
  const internals = scene as any;
  const view = lockedView();
  scene.updateObjects([view]);
  const mesh: THREE.Group = internals.objects.get(view.id).mesh;
  const geometry: THREE.BufferGeometry[] = [];
  let disposed = 0;
  mesh.traverse((node) => {
    if (node instanceof THREE.Mesh) { geometry.push(node.geometry); node.geometry.addEventListener("dispose", () => disposed++); }
  });
  const next = { ...view, lock: { ...view.lock!, available: true }, position: [3, 0, 5] as [number, number, number], rotation: [0, 30, 0] as [number, number, number], open: true };
  scene.updateObjects([next]);
  assert.equal(internals.objects.get(view.id).mesh, mesh);
  assert.equal(internals.pickable.get(mesh), next);
  assert.equal(disposed, 0);
  assert.deepEqual(mesh.position.toArray(), next.position);
  assert.equal(mesh.rotation.order, "ZYX");
  assert.equal(mesh.getObjectByName("object-hinge")?.rotation.y, -THREE.MathUtils.degToRad(110));
  const after: THREE.BufferGeometry[] = [];
  mesh.traverse((node) => { if (node instanceof THREE.Mesh) after.push(node.geometry); });
  assert.deepEqual(after, geometry);
  scene.updateObjects([{ ...next, text: "changed visual signature" }]);
  assert.notEqual(internals.objects.get(view.id).mesh, mesh);
  assert.ok(disposed > 0);
}));

test("idle and paused rooms stop drawing but state, camera, and visibility changes wake them", () => withScene((scene, flush, frames, draws, document) => {
  flush(); assert.equal(draws.length, 1); assert.equal(frames.size, 0);
  scene.enable(false); flush(200); assert.equal(frames.size, 0);
  const enabledDraws = draws.length;
  scene.disable(); flush(300); assert.equal(draws.length, enabledDraws + 1); assert.equal(frames.size, 0);
  scene.updateObjects([lockedView()]); flush(400); assert.equal(draws.length, enabledDraws + 2); assert.equal(frames.size, 0);
  document.hidden = true; document.dispatchEvent(new Event("visibilitychange"));
  scene.updateObjects([{ ...lockedView(), open: true }]); assert.equal(frames.size, 0);
  document.hidden = false; document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(frames.size, 1); flush(10_000); assert.equal(frames.size, 0);
  scene.enable(false); flush(10_100);
  (scene as any).look(20, 0); assert.equal(frames.size, 1); flush(10_200);
}));

test("remote movement keeps rendering behind a paused menu then becomes idle", () => withScene((scene, flush, frames, draws) => {
  flush();
  const internals = scene as any;
  const mesh = new THREE.Group(); mesh.position.set(1, 0, 1); internals.scene.add(mesh);
  internals.players.set("remote", { mesh, position: mesh.position.clone(), yaw: 0 });
  scene.disable(); flush(200);
  scene.updatePlayers([{ id: "remote", name: "Remote", color: "#ffffff", position: [2, 0, 1], yaw: 0.5 }]);
  const before = draws.length;
  for (let time = 300; frames.size && time < 3000; time += 16) flush(time);
  assert.ok(draws.length > before + 1);
  assert.deepEqual(mesh.position.toArray(), [2, 0, 1]);
  assert.equal(mesh.rotation.y, 0.5);
  assert.equal(frames.size, 0);
}));

test("static inspection renders once and does not redraw with remote interpolation", () => withScene((scene, flush, frames) => {
  flush();
  const internals = scene as any;
  let inspectionDraws = 0;
  internals.inspection = {};
  internals.inspectionRenderer = { clear() {}, render() { inspectionDraws++; }, dispose() {}, domElement: { remove() {} } };
  internals.requestRender(); flush(200);
  assert.equal(inspectionDraws, 1); assert.equal(frames.size, 0);
  const mesh = new THREE.Group(); mesh.position.set(1, 0, 1); internals.scene.add(mesh);
  internals.players.set("remote", { mesh, position: new THREE.Vector3(2, 0, 1), yaw: 0 });
  internals.requestRender(false);
  for (let time = 300; frames.size && time < 3000; time += 16) flush(time);
  assert.equal(inspectionDraws, 1);
}));

function pickingFixture() {
  const camera = new THREE.PerspectiveCamera(68, 1, 0.025, 128);
  camera.position.set(0, 1.58, 0); camera.lookAt(0, 1.58, 1); camera.updateMatrixWorld(true);
  const feet = new THREE.Vector3();
  const view: ObjectView = { id: "near", type: "puzzle-piece", position: [0, 1.58, 1], rotation: [0, 0, 0], canBePickedUp: true };
  const mesh = new THREE.Group(); mesh.position.fromArray(view.position);
  const body = new THREE.Mesh(new THREE.BoxGeometry(.3, .3, .05), new THREE.MeshBasicMaterial()); mesh.add(body); mesh.updateMatrixWorld(true);
  return { camera, feet, view, mesh, body, objects: new Map<THREE.Object3D, ObjectView>([[mesh, view]]), shell: new THREE.Group() };
}

test("target cache skips stationary raycasts and refreshes for camera or object changes", () => {
  const f = pickingFixture(), targeting = new InteractionTargeting();
  let casts = 0; const original = f.body.raycast;
  f.body.raycast = function(ray, hits) { casts++; original.call(this, ray, hits); };
  assert.equal(targeting.find(f.camera, f.feet, f.shell, f.objects), f.view);
  const before = casts;
  for (let i = 0; i < 100; i++) assert.equal(targeting.find(f.camera, f.feet, f.shell, f.objects), f.view);
  assert.equal(casts, before);
  f.camera.lookAt(0.05, 1.58, 1); f.camera.updateMatrixWorld(true);
  assert.equal(targeting.find(f.camera, f.feet, f.shell, f.objects), f.view); assert.ok(casts > before);
  const next = { ...f.view, canBePickedUp: false }; f.objects.set(f.mesh, next); targeting.invalidate();
  assert.equal(targeting.find(f.camera, f.feet, f.shell, f.objects), undefined);
  f.mesh.position.set(5, 1.58, 1); f.mesh.updateMatrixWorld(true); targeting.invalidate();
  assert.equal(targeting.find(f.camera, f.feet, f.shell, f.objects), undefined);
});

test("range broad phase excludes remote meshes and retains large occluders with far-away origins", () => {
  const f = pickingFixture(), targeting = new InteractionTargeting();
  const far = new THREE.Group(); far.position.set(100, 1.58, 1);
  const body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()); far.add(body); far.updateMatrixWorld(true);
  let casts = 0; body.raycast = () => { casts++; };
  f.objects.set(far, { ...f.view, id: "far", position: [100, 1.58, 1] });
  assert.equal(targeting.find(f.camera, f.feet, f.shell, f.objects), f.view); assert.equal(casts, 0);
  const blocker = new THREE.Group(); blocker.position.set(5, 1.58, .5);
  blocker.add(new THREE.Mesh(new THREE.BoxGeometry(12, 3, .1), new THREE.MeshBasicMaterial())); blocker.updateMatrixWorld(true);
  f.objects.set(blocker, { id: "blocker", type: "prop", position: [5, 1.58, .5], rotation: [0, 0, 0], canBePickedUp: false });
  targeting.invalidate();
  assert.equal(targeting.find(f.camera, f.feet, f.shell, f.objects), undefined);
});
