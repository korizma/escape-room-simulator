# JSON Room Design

```json
[
  {
    "id": "first-room",
    "size": { "width": 8, "depth": 6, "height": 3 },
    "spawns": [
      { "position": [1, 0, 1] },
      { "position": [1, 0, 2] }
    ],
    "objects": [
      {
        "id": "safe-code-note",
        "type": "document",
        "location": { "position": [2, 0.01, 2], "rotation": [-90, 0, 0] },
        "logic": {
          "starting": true,
          "content": "Safe code: 0427"
        }
      },
      {
        "id": "safe",
        "type": "safe",
        "location": { "position": [5, 0, 4], "rotation": [0, 180, 0] },
        "logic": {
          "id": "open-safe",
          "starting": true,
          "requiredClues": ["safe-code-note"],
          "mechanism": { "type": "code-lock", "code": "0427" },
          "reveals": "open-exit"
        }
      },
      {
        "id": "exit-key",
        "type": "key",
        "location": { "position": [5, 0.4, 4] },
        "logic": {
          "insideObjectId": "safe"
        }
      },
      {
        "id": "exit-door",
        "type": "door",
        "location": { "position": [8, 0, 3], "rotation": [0, -90, 0] },
        "logic": {
          "id": "open-exit",
          "starting": false,
          "requiredClues": ["exit-key"],
          "mechanism": { "type": "key-lock" },
          "completesRoom": true
        }
      }
    ]
  }
]
```

## Rooms

The top-level array contains room definitions. Each room has a unique `id`, its dimensions in meters, player spawn points, and an `objects` array. Positions are `[x, y, z]` in meters from the southwest floor corner. X points east, Y up, and Z north. Optional rotation uses degrees around X, Y, and Z in that order and defaults to zero.

## Objects

Each object has an `id`, a `type`, and a `location`. The type supplies its default shape, collision, and interactions. An object can omit `logic` if it needs no custom behavior. Object and puzzle IDs are unique within each room, and their references stay within that room.

## Object logic

- A `document` or `surface-marking` uses its object ID as the clue ID. Its `logic` defines its `content` and whether it is available at the start.
- A key with `insideObjectId` becomes accessible when its container opens.
- A lock is defined by the `logic` of the object it controls. The lock has its own puzzle ID, starting availability, required clues or key, and mechanism. A code lock checks the exact digit string. A key lock checks the key the player uses.
- Solving a lock opens its object. Its optional `reveals` names one clue object or puzzle to make available. A solved puzzle with `completesRoom` set to `true` ends the room for all players.

In this example, the note gives the safe code. Opening the safe makes the key accessible and reveals the exit puzzle. Using the key on the exit door completes the room.
