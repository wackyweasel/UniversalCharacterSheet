import { describe, expect, it } from 'vitest';
import { EXTRA_DICE_FACE_COUNTS, computeFaceUvs, getDiceSolid, isExtraDiceShapeSupported } from './extraDiceShapes';

const KNOWN_VERTEX_COUNTS: Record<number, number> = { 24: 26, 30: 32, 48: 26, 60: 62, 120: 62 };

const subtract = (a: number[], b: number[]) => a.map((value, index) => value - b[index]);
const dot = (a: number[], b: number[]) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const cross = (a: number[], b: number[]) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

describe('extra 3D dice shapes', () => {
  it('covers the Catalan solids and the larger trapezohedra', () => {
    expect(EXTRA_DICE_FACE_COUNTS).toEqual(expect.arrayContaining([14, 16, 24, 28, 30, 48, 60, 120]));
    expect(EXTRA_DICE_FACE_COUNTS).not.toEqual(expect.arrayContaining([12, 20, 100]));
    expect(isExtraDiceShapeSupported(120)).toBe(true);
    expect(isExtraDiceShapeSupported(22)).toBe(true);
    expect(isExtraDiceShapeSupported(21)).toBe(false);
    expect(getDiceSolid(20)).toBeNull();
  });

  it.each(EXTRA_DICE_FACE_COUNTS)('builds a valid convex d%i', (faceCount) => {
    const solid = getDiceSolid(faceCount);
    expect(solid).not.toBeNull();
    const { vertices, faces } = solid!;

    expect(faces).toHaveLength(faceCount);
    if (KNOWN_VERTEX_COUNTS[faceCount]) expect(vertices).toHaveLength(KNOWN_VERTEX_COUNTS[faceCount]);

    const edgeCount = faces.reduce((sum, face) => sum + face.length - 1, 0) / 2;
    expect(vertices.length - edgeCount + faceCount).toBe(2);
    expect(Math.max(...vertices.map((vertex) => Math.hypot(...vertex)))).toBeCloseTo(1, 9);

    faces.forEach((face) => {
      const indices = face.slice(0, -1);
      const [a, b, c] = indices.map((index) => vertices[index]);
      const normal = cross(subtract(b, a), subtract(c, a));
      const length = Math.hypot(...normal);
      const unit = normal.map((value) => value / length);

      // Wound counter-clockwise from outside, flat, and with every vertex of the die behind the face.
      expect(dot(unit, a)).toBeGreaterThan(0);
      indices.forEach((index) => expect(dot(unit, subtract(vertices[index], a))).toBeCloseTo(0, 8));
      vertices.forEach((vertex) => expect(dot(unit, subtract(vertex, a))).toBeLessThan(1e-8));
    });

    const numbers = faces.map((face) => face[face.length - 1]).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: faceCount }, (_, index) => index + 1));
  });

  it.each([24, 30, 48, 60, 120])('puts opposite faces of the d%i on numbers that add up to one more than the face count', (faceCount) => {
    const { vertices, faces } = getDiceSolid(faceCount)!;
    const normals = faces.map((face) => {
      const [a, b, c] = face.slice(0, 3).map((index) => vertices[index]);
      const normal = cross(subtract(b, a), subtract(c, a));
      return normal.map((value) => value / Math.hypot(...normal));
    });

    normals.forEach((normal, index) => {
      const opposite = normals.findIndex((other) => dot(other, normal) < -1 + 1e-6);
      expect(faces[index][faces[index].length - 1] + faces[opposite][faces[opposite].length - 1]).toBe(faceCount + 1);
    });
  });

  it('keeps each face label inside its face, centred and upright', () => {
    const { vertices, faces } = getDiceSolid(24)!;
    const positions = faces[0].slice(0, -1).map((index) => vertices[index]);
    const uvs = computeFaceUvs(positions, 2);

    expect(uvs).toHaveLength(positions.length);
    uvs.forEach(([u, v]) => {
      expect(u).toBeGreaterThan(-1);
      expect(u).toBeLessThan(2);
      expect(v).toBeGreaterThan(-1);
      expect(v).toBeLessThan(2);
    });

    const xs = uvs.map(([u]) => u);
    const ys = uvs.map(([, v]) => v);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(0.5, 0);
    expect(Math.max(...ys) - 0.5).toBeGreaterThan(0.5 - Math.min(...ys));
  });
});
