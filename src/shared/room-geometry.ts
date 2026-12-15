import { getDefaultAppearance } from "./object-catalog.js";

// Compatibility exports; the catalog owns all default object dimensions.
export const PROP_SIZE = getDefaultAppearance("prop").size;
export const SAFE_SIZE = getDefaultAppearance("safe").size;
export const DOOR_SIZE = getDefaultAppearance("door").size;
