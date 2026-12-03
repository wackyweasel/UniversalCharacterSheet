import { EXTRA_DICE_FACE_COUNTS } from './extraDiceShapes';

const NATIVE_FACE_COUNTS = [2, 4, 6, 8, 10, 12, 20, ...EXTRA_DICE_FACE_COUNTS].sort((a, b) => a - b);
const NATIVE_FACE_SET = new Set(NATIVE_FACE_COUNTS);

/** Whether the 3D dice have a shape with exactly this many faces. */
export const isNativePhysicalDie = (faces: number): boolean => NATIVE_FACE_SET.has(faces);

export interface VirtualDie {
  /** Face count of the shape that stands in for the die. */
  physicalFaces: number;
  /** How many faces of that shape carry each value. */
  repeat: number;
  /** The value of the die (1 to its face count) that a roll of the shape stands for. */
  valueOf: (physicalValue: number) => number;
}

/**
 * A die with no shape of its own (a d1, d3, d5...) is shown as the smallest shape whose faces split evenly into
 * its values: a d1 is a coin with 1 on both sides, a d3 a d6 numbered 1, 1, 2, 2, 3, 3.
 */
export const getVirtualDie = (faces: number): VirtualDie | null => {
  if (!Number.isInteger(faces) || faces < 1 || isNativePhysicalDie(faces)) return null;

  const physicalFaces = NATIVE_FACE_COUNTS.find((candidate) => candidate % faces === 0);
  if (!physicalFaces) return null;

  const repeat = physicalFaces / faces;
  return {
    physicalFaces,
    repeat,
    valueOf: (physicalValue) => Math.floor((physicalValue - 1) / repeat) + 1,
  };
};

/** The labels of a virtual die laid out over the faces of the shape that stands in for it. */
export const repeatLabels = (labels: string[], repeat: number): string[] => (
  labels.flatMap((label) => Array.from({ length: repeat }, () => label))
);
