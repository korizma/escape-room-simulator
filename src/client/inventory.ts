import type { ObjectView } from "../shared/protocol.js";

export function keyForInteraction(items: readonly ObjectView[], selectedSlot: number): string | undefined {
  const item = items[selectedSlot];
  return item?.type === "key" ? item.id : undefined;
}
