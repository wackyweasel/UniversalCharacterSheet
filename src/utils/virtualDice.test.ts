import { describe, expect, it } from 'vitest';
import { getVirtualDie, isNativePhysicalDie, repeatLabels } from './virtualDice';

describe('getVirtualDie', () => {
  it('shows a d1 as a coin and a d3 as a d6', () => {
    expect(getVirtualDie(1)).toMatchObject({ physicalFaces: 2, repeat: 2 });
    expect(getVirtualDie(3)).toMatchObject({ physicalFaces: 6, repeat: 2 });
  });

  it('uses the smallest shape that splits evenly', () => {
    expect(getVirtualDie(5)?.physicalFaces).toBe(10);
    expect(getVirtualDie(7)?.physicalFaces).toBe(14);
    expect(getVirtualDie(9)?.physicalFaces).toBe(18);
    expect(getVirtualDie(40)?.physicalFaces).toBe(120);
  });

  it('leaves dice with a shape of their own and dice without a fit alone', () => {
    [2, 4, 6, 8, 10, 12, 20, 24, 28, 120].forEach((faces) => {
      expect(isNativePhysicalDie(faces)).toBe(true);
      expect(getVirtualDie(faces)).toBeNull();
    });
    [0, 100, 19, 2.5].forEach((faces) => expect(getVirtualDie(faces)).toBeNull());
  });

  it('gives every value the same number of faces', () => {
    for (let faces = 1; faces <= 120; faces += 1) {
      const die = getVirtualDie(faces);
      if (!die) continue;
      const counts = new Array<number>(faces).fill(0);
      for (let physical = 1; physical <= die.physicalFaces; physical += 1) counts[die.valueOf(physical) - 1] += 1;
      expect(new Set(counts)).toEqual(new Set([die.repeat]));
    }
  });

  it('numbers a d3 as 1, 1, 2, 2, 3, 3', () => {
    const die = getVirtualDie(3)!;
    expect([1, 2, 3, 4, 5, 6].map(die.valueOf)).toEqual([1, 1, 2, 2, 3, 3]);
    expect(repeatLabels(['1', '2', '3'], die.repeat)).toEqual(['1', '1', '2', '2', '3', '3']);
  });
});
