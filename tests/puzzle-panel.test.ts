import assert from "node:assert/strict";
import { test } from "node:test";
import { fitOverlayPose, telegraphFrames } from "../src/client/puzzle-panel.js";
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

  let pose = fitOverlayPose(view, { x: 0, y: 0, turn: 1 });
  pose = fitOverlayPose(view, { x: pose.x + 1, y: pose.y + 1, turn: pose.turn });
  assert.deepEqual(pose, { x: 4, y: 1, turn: 1 });
  assert.deepEqual(fitOverlayPose(view, { x: 2, y: 1, turn: 4 }), { x: 2, y: 1, turn: 0 });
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
