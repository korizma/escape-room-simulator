import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { fitOverlayPose, registrationMarkPath, telegraphFrames } from "../src/client/puzzle-panel.js";
import { interact, startProgress, viewState } from "../src/server/puzzles.js";
import { loadRooms, overlayFits } from "../src/server/rooms.js";
import type { ClientMessage, PuzzleAction } from "../src/shared/protocol.js";
import { transformOverlayPoint } from "../src/shared/protocol.js";
import type { GridPoint, PuzzleView } from "../src/shared/protocol.js";

type Overlay = Extract<PuzzleView, { type: "overlay-align" }>;

test("overlay movement and turns keep the whole tracing sheet on the map", () => {
  const view: Overlay = {
    type: "overlay-align", itemId: "sheet", installed: true, grid: [9, 7], sheet: [4, 4],
    pose: { x: 0, y: 0, turn: 0 }, registrations: [],
  };
  const corners: GridPoint[] = [[0, 0], [0, 3], [3, 0], [3, 3]];
  for (const x of [-1, 0, 4, 8, 9]) {
    for (const y of [-1, 0, 3, 6, 7]) {
      for (let turn = 0; turn < 4; turn++) {
        const pose = fitOverlayPose(view, { x, y, turn });
        assert.equal(pose.turn, turn);
        for (const point of corners) {
          const [column, row] = transformOverlayPoint(point, pose);
          assert.ok(column >= 0 && column < 9);
          assert.ok(row >= 0 && row < 7);
        }
      }
    }
  }

  const fractional = fitOverlayPose(view, { x: 2.375, y: 1.625, turn: 0 });
  assert.deepEqual(fractional, { x: 2.375, y: 1.625, turn: 0 });
  assert.ok(overlayFits({ type: "overlay-align", grid: view.grid, sheet: view.sheet, initial: view.pose, registrations: [] }, fractional));
  for (let turn = 0; turn < 4; turn++) {
    const pose = fitOverlayPose(view, { x: 2.375, y: 3.625, turn });
    assert.ok(overlayFits({ type: "overlay-align", grid: view.grid, sheet: view.sheet, initial: view.pose, registrations: [] }, pose));
    for (const point of corners) {
      const [column, row] = transformOverlayPoint(point, pose);
      assert.ok(column >= 0 && column <= 8);
      assert.ok(row >= 0 && row <= 6);
    }
  }
  assert.deepEqual(fitOverlayPose(view, { x: 5.25, y: 1.5, turn: 0 }), { x: 5, y: 1.5, turn: 0 });
  assert.ok(!overlayFits({ type: "overlay-align", grid: view.grid, sheet: view.sheet, initial: view.pose, registrations: [] }, { x: 5.01, y: 1, turn: 0 }));

  let pose = fitOverlayPose(view, { x: 0, y: 0, turn: 1 });
  pose = fitOverlayPose(view, { x: pose.x + 1, y: pose.y + 1, turn: pose.turn });
  assert.deepEqual(pose, { x: 4, y: 1, turn: 1 });
  assert.deepEqual(fitOverlayPose(view, { x: 2, y: 1, turn: 4 }), { x: 2, y: 1, turn: 0 });
});

test("registration cutouts stay local to their hole instead of extending across the tracing sheet", () => {
  assert.equal(registrationMarkPath(0, [4, 1]), "M4 1m-.2 0a.2 .2 0 1 0 .4 0a.2 .2 0 1 0-.4 0Z");
  assert.equal(registrationMarkPath(1, [2, 0]), "M2 0m-.22-.26v.52l.49-.26Z");
  assert.equal(registrationMarkPath(2, [0, 3]), "M0 3m-.19-.19h.38v.38h-.38Z");
});

test("Sherlock UI-generated transforms cannot solve until the authored alignment is reached", () => {
  const room = loadRooms(resolve("rooms")).get("sherlock-holmes-silent-dispatch");
  assert.ok(room);
  let progress = startProgress(room);
  const playerId = "detective";
  const act = (message: Extract<ClientMessage, { objectId: string }>) => {
    const object = room.objects.find(({ id }) => id === message.objectId);
    assert.ok(object, message.objectId);
    const outcome = interact(room, progress, playerId, [object.position[0], 0, object.position[2]], message);
    if (!("error" in outcome) && outcome.progress) progress = outcome.progress;
    return outcome;
  };
  const sendPuzzle = (objectId: string, action: PuzzleAction) => act({ type: "puzzleAction", objectId, action });
  const accepted = (message: Extract<ClientMessage, { objectId: string }>) => {
    const outcome = act(message);
    assert.ok(!("error" in outcome), "error" in outcome ? outcome.error : "");
  };

  accepted({ type: "pickUpItem", objectId: "magnifier" });
  accepted({ type: "inspect", objectId: "boot-evidence", toolId: "magnifier" });
  accepted({ type: "puzzleAction", objectId: "boot-evidence", action: { type: "select", choiceId: "moon-card" } });
  accepted({ type: "puzzleAction", objectId: "boot-evidence", action: { type: "submit" } });
  accepted({ type: "pickUpItem", objectId: "route-tracing-sheet" });
  accepted({ type: "puzzleAction", objectId: "route-board", action: { type: "install", itemId: "route-tracing-sheet" } });

  const overlay = (): Overlay => {
    const puzzle = viewState(room, progress, playerId).objects.find(({ id }) => id === "route-board")?.puzzle;
    assert.ok(puzzle?.type === "overlay-align");
    return puzzle;
  };
  const step = (x: number, y: number, turn = 0) => {
    const current = overlay();
    const pose = fitOverlayPose(current, { x: current.pose.x + x, y: current.pose.y + y, turn: current.pose.turn + turn });
    accepted({ type: "puzzleAction", objectId: "route-board", action: { type: "transform", pose } });
    return pose;
  };

  assert.deepEqual(step(0, 0, 1), { x: 3, y: 0, turn: 1 });
  assert.ok("error" in sendPuzzle("route-board", { type: "submit" }));
  assert.ok(!progress.solved.includes("align-route-map"));
  assert.ok(!viewState(room, progress, playerId).clues.some(({ objectId }) => objectId === "map-discovery"));
  assert.deepEqual(step(1, 0), { x: 4, y: 0, turn: 1 });
  assert.deepEqual(step(0, 1), { x: 4, y: 1, turn: 1 });
  const fractionalPose = { x: 4.25, y: 1.1, turn: 1 };
  accepted({ type: "puzzleAction", objectId: "route-board", action: { type: "transform", pose: fractionalPose } });
  assert.deepEqual(overlay().pose, fractionalPose, "the server retains the fractional transform");
  assert.ok("error" in sendPuzzle("route-board", { type: "submit" }));
  assert.ok(!progress.solved.includes("align-route-map"));
  accepted({ type: "puzzleAction", objectId: "route-board", action: { type: "transform", pose: { x: 4.05, y: 0.95, turn: 1 } } });
  accepted({ type: "puzzleAction", objectId: "route-board", action: { type: "submit" } });
  assert.ok(progress.solved.includes("align-route-map"));
  assert.ok(viewState(room, progress, playerId).clues.some(({ objectId }) => objectId === "map-discovery"));
});

test("the telegraph plays the authored dot and dash durations with longer group gaps", () => {
  const frames = telegraphFrames([".-", "-..", "--"]);
  assert.deepEqual(frames.filter(({ pulseIndex }) => pulseIndex >= 0).map(({ groupIndex, pulseIndex, units }) => [groupIndex, pulseIndex, units]), [
    [0, 0, 1], [0, 1, 3],
    [1, 0, 3], [1, 1, 1], [1, 2, 1],
    [2, 0, 3], [2, 1, 3],
  ]);
  assert.deepEqual(frames.filter(({ pulseIndex }) => pulseIndex === -1).map(({ units }) => units), [1, 4, 1, 1, 4, 1, 4]);
});
