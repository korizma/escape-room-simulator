import * as THREE from "three";

interface Entry {
  texture: THREE.CanvasTexture;
  references: number;
  bytes: number;
}

const owners = new WeakMap<THREE.Texture, TextTextureCache>();

/** Keep active textures shared, plus a bounded LRU of released rasterizations. */
export class TextTextureCache {
  private readonly entries = new Map<string, Entry>();
  private readonly keys = new Map<THREE.Texture, string>();
  private idleBytes = 0;

  constructor(private readonly idleBudget = 16 * 1024 * 1024) {}

  acquire(key: string, draw: () => HTMLCanvasElement | undefined): THREE.CanvasTexture | undefined {
    const entry = this.entries.get(key);
    if (entry) {
      if (entry.references === 0) this.idleBytes -= entry.bytes;
      entry.references += 1;
      this.entries.delete(key);
      this.entries.set(key, entry);
      return entry.texture;
    }
    const canvas = draw();
    if (!canvas) return;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    this.entries.set(key, { texture, references: 1, bytes: canvas.width * canvas.height * 4 });
    this.keys.set(texture, key);
    owners.set(texture, this);
    return texture;
  }

  release(texture: THREE.Texture) {
    const key = this.keys.get(texture);
    const entry = key === undefined ? undefined : this.entries.get(key);
    if (!entry || entry.references === 0) return;
    entry.references -= 1;
    if (entry.references !== 0) return;
    this.idleBytes += entry.bytes;
    // Map iteration is oldest first. Active entries never count against the idle budget.
    this.entries.delete(key!);
    this.entries.set(key!, entry);
    for (const [candidate, idle] of this.entries) {
      if (this.idleBytes <= this.idleBudget) break;
      if (idle.references !== 0) continue;
      this.entries.delete(candidate);
      this.keys.delete(idle.texture);
      this.idleBytes -= idle.bytes;
      idle.texture.dispose();
    }
  }

  dispose() {
    for (const { texture } of this.entries.values()) texture.dispose();
    this.entries.clear();
    this.keys.clear();
    this.idleBytes = 0;
  }
}

/** Text maps belong to their cache; other model maps retain ordinary ownership. */
export function releaseObjectTexture(texture: THREE.Texture) {
  const owner = owners.get(texture);
  if (owner) owner.release(texture);
  else texture.dispose();
}
