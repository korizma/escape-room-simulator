import * as THREE from "three";
import type { ObjectView } from "../shared/protocol.js";
import { getDefaultAppearance } from "../shared/object-catalog.js";

/** Attach authored clue art to its model's paper face; UI inspection uses the same asset. */
export function attachVisualClue(group: THREE.Group, object: ObjectView, loaded: () => void) {
  if (!object.visual || typeof document === "undefined" || typeof document.createElementNS !== "function") return;
  const appearance = object.appearance ?? getDefaultAppearance(object.type);
  const mount = group.getObjectByName("clue-surface");
  const [width, height] = mount?.userData.size as [number, number] | undefined ?? [appearance.size[0], appearance.size[1]];
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 });
  const print = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  print.name = "visual-clue";
  if (mount) {
    print.position.z = 0.001;
    mount.add(print);
  } else {
    print.position.set(0, object.type === "document" || object.type === "surface-marking" ? 0 : height / 2,
      appearance.size[2] * (appearance.model === "wall-notice" ? 0.59 : 0.56) + 0.0005);
    group.add(print);
  }
  const texture = new THREE.TextureLoader().load(object.visual.src, () => {
    if (group.userData.disposed) return;
    loaded();
  }, undefined, () => {
    // The clue panel retains its accessible description if an asset cannot load.
    if (!group.userData.disposed) loaded();
  });
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  material.map = texture;
}
