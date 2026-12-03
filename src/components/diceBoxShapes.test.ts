import { describe, expect, it } from 'vitest';
import type DiceBox from '@3d-dice/dice-box-threejs';
import { installCoinResultFix } from './diceBoxShapes';

const makeDiceBox = (quaternion: { x: number; y: number; z: number; w: number }, shape = 'd2') => {
  const factory = {
    constructor: { dice: { d2: { values: [1, 2], labels: ['', '1', '2'] } } },
    create: () => ({
      shape,
      notation: { type: 'd2' },
      body: { quaternion },
      resultReason: 'natural',
      getFaceValue: () => ({ value: 1, label: 'library', reason: 'natural' }),
    }),
  };
  return { DiceFactory: factory } as unknown as DiceBox & { DiceFactory: typeof factory };
};

describe('installCoinResultFix', () => {
  it('reports the coin side that points up', () => {
    // A quarter turn about x takes the coin axis (local +y) to world +z, and the opposite turn to -z.
    const quarterTurn = Math.SQRT1_2;
    const first = makeDiceBox({ x: quarterTurn, y: 0, z: 0, w: quarterTurn });
    const second = makeDiceBox({ x: -quarterTurn, y: 0, z: 0, w: quarterTurn });
    [first, second].forEach((box) => installCoinResultFix(box));

    const read = (box: typeof first) => (box.DiceFactory.create() as unknown as { getFaceValue: () => { value: number; label: string } }).getFaceValue();
    expect(read(first)).toMatchObject({ value: 1, label: '1' });
    expect(read(second)).toMatchObject({ value: 2, label: '2' });
  });

  it('leaves other dice alone', () => {
    const box = makeDiceBox({ x: 0, y: 0, z: 0, w: 1 }, 'd20');
    installCoinResultFix(box);
    const die = box.DiceFactory.create() as unknown as { getFaceValue: () => { label: string } };
    expect(die.getFaceValue().label).toBe('library');
  });
});
