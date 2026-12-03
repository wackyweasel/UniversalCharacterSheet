export type Vec3 = [number, number, number];

/**
 * A convex polyhedron that can be rolled as a die.
 * `vertices` are scaled so the farthest one is at distance 1 from the centre.
 * Every entry of `faces` lists vertex indices counter-clockwise as seen from outside,
 * followed by the face number (1..faceCount).
 */
export interface DiceSolid {
  faceCount: number;
  vertices: Vec3[];
  faces: number[][];
}

const EPSILON = 1e-9;
const PHI = (1 + Math.sqrt(5)) / 2;
const SQRT2 = Math.sqrt(2);

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const length = (a: Vec3) => Math.sqrt(dot(a, a));
const scale = (a: Vec3, factor: number): Vec3 => [a[0] * factor, a[1] * factor, a[2] * factor];
const normalize = (a: Vec3): Vec3 => scale(a, 1 / length(a));

const pointKey = (point: Vec3) => point.map((value) => Math.round(value * 1e6)).join(',');

const unique = (points: Vec3[]): Vec3[] => {
  const seen = new Map<string, Vec3>();
  points.forEach((point) => {
    const key = pointKey(point.map((value) => (value === 0 ? 0 : value)) as Vec3);
    if (!seen.has(key)) seen.set(key, point);
  });
  return [...seen.values()];
};

const withSigns = (points: Vec3[]): Vec3[] => unique(points.flatMap(([x, y, z]) => (
  [1, -1].flatMap((sx) => [1, -1].flatMap((sy) => [1, -1].map((sz): Vec3 => [sx * x, sy * y, sz * z])))
)));

const cyclic = (points: Vec3[]): Vec3[] => points.flatMap(([x, y, z]): Vec3[] => [[x, y, z], [y, z, x], [z, x, y]]);

const permutations = (points: Vec3[]): Vec3[] => points.flatMap(([x, y, z]): Vec3[] => [
  [x, y, z], [y, z, x], [z, x, y], [x, z, y], [z, y, x], [y, x, z],
]);

/** Vertices of the Archimedean solids; the Catalan solids are their duals. */
const ARCHIMEDEAN_VERTICES: Record<number, () => Vec3[]> = {
  // Rhombicuboctahedron -> deltoidal icositetrahedron
  24: () => withSigns(cyclic([[1, 1, 1 + SQRT2]])),
  // Icosidodecahedron -> rhombic triacontahedron
  30: () => withSigns([...cyclic([[0, 0, PHI]]), ...cyclic([[0.5, PHI / 2, PHI * PHI / 2]])]),
  // Truncated cuboctahedron -> disdyakis dodecahedron
  48: () => withSigns(permutations([[1, 1 + SQRT2, 1 + 2 * SQRT2]])),
  // Rhombicosidodecahedron -> deltoidal hexecontahedron
  60: () => withSigns(cyclic([
    [1, 1, PHI ** 3],
    [PHI ** 2, PHI, 2 * PHI],
    [2 + PHI, 0, PHI ** 2],
  ])),
  // Truncated icosidodecahedron -> disdyakis triacontahedron
  120: () => withSigns(cyclic([
    [1 / PHI, 1 / PHI, 3 + PHI],
    [2 / PHI, PHI, 1 + 2 * PHI],
    [1 / PHI, PHI ** 2, -1 + 3 * PHI],
    [-1 + 2 * PHI, 2, 2 + PHI],
    [PHI, 3, 2 * PHI],
  ])),
};

export const MIN_TRAPEZOHEDRON_FACES = 14;
export const MAX_TRAPEZOHEDRON_FACES = 36;

const isTrapezohedronFaceCount = (faces: number) => (
  Number.isInteger(faces)
  && faces % 2 === 0
  && faces >= MIN_TRAPEZOHEDRON_FACES
  && faces <= MAX_TRAPEZOHEDRON_FACES
  && !(faces in ARCHIMEDEAN_VERTICES)
  && faces !== 20
);

/** The face counts that have a 3D shape here beyond the standard d4-d20 dice. */
export const EXTRA_DICE_FACE_COUNTS: number[] = [
  ...Array.from({ length: (MAX_TRAPEZOHEDRON_FACES - MIN_TRAPEZOHEDRON_FACES) / 2 + 1 }, (_, index) => (
    MIN_TRAPEZOHEDRON_FACES + index * 2
  )).filter(isTrapezohedronFaceCount),
  ...Object.keys(ARCHIMEDEAN_VERTICES).map(Number),
].sort((a, b) => a - b);

/** Polar dual of the polytope whose vertices are `points`: all its faces are tangent to the unit sphere. */
const buildDual = (points: Vec3[]): { vertices: Vec3[]; faces: number[][] } => {
  const normals = points.map(normalize);
  const found = new Map<string, Vec3>();

  for (let i = 0; i < normals.length; i += 1) {
    for (let j = i + 1; j < normals.length; j += 1) {
      for (let k = j + 1; k < normals.length; k += 1) {
        const a = normals[i];
        const b = normals[j];
        const c = normals[k];
        const bc = cross(b, c);
        const determinant = dot(a, bc);
        if (Math.abs(determinant) < EPSILON) continue;

        const ca = cross(c, a);
        const ab = cross(a, b);
        const vertex: Vec3 = [
          (bc[0] + ca[0] + ab[0]) / determinant,
          (bc[1] + ca[1] + ab[1]) / determinant,
          (bc[2] + ca[2] + ab[2]) / determinant,
        ];

        if (normals.every((normal) => dot(normal, vertex) <= 1 + EPSILON)) {
          found.set(pointKey(vertex), vertex);
        }
      }
    }
  }

  const vertices = [...found.values()];
  const faces = normals.map((normal) => (
    vertices
      .map((vertex, index) => ({ vertex, index }))
      .filter(({ vertex }) => dot(normal, vertex) >= 1 - EPSILON)
  ));

  return { vertices, faces: faces.map((face, faceIndex) => orderCounterClockwise(face, normals[faceIndex])) };
};

const orderCounterClockwise = (face: { vertex: Vec3; index: number }[], normal: Vec3): number[] => {
  const center = scale(
    face.reduce<Vec3>((sum, { vertex }) => [sum[0] + vertex[0], sum[1] + vertex[1], sum[2] + vertex[2]], [0, 0, 0]),
    1 / face.length,
  );
  const seed: Vec3 = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = normalize(cross(normal, seed));
  const v = cross(normal, u);

  return face
    .map(({ vertex, index }) => {
      const offset = sub(vertex, center);
      return { index, angle: Math.atan2(dot(offset, v), dot(offset, u)) };
    })
    .sort((a, b) => a.angle - b.angle)
    .map(({ index }) => index);
};

/** An n-gonal trapezohedron (2n kite faces), the shape of the d10 generalised to more faces. */
const buildTrapezohedron = (faceCount: number): { vertices: Vec3[]; faces: number[][] } => {
  const sides = faceCount / 2;
  const step = Math.PI / sides;
  const ringHeight = (1 - Math.cos(step)) / (1 + Math.cos(step));
  const ring: Vec3[] = Array.from({ length: faceCount }, (_, index): Vec3 => [
    Math.cos(index * step),
    Math.sin(index * step),
    index % 2 === 0 ? ringHeight : -ringHeight,
  ]);
  const vertices: Vec3[] = [...ring, [0, 0, 1], [0, 0, -1]];
  const top = faceCount;
  const bottom = faceCount + 1;
  const at = (index: number) => index % faceCount;

  const faces: number[][] = [];
  for (let side = 0; side < sides; side += 1) {
    faces.push([at(2 * side), at(2 * side + 1), at(2 * side + 2), top]);
    faces.push([at(2 * side + 1), at(2 * side + 2), at(2 * side + 3), bottom]);
  }

  return { vertices, faces };
};

const faceNormal = (vertices: Vec3[], face: number[]): Vec3 => {
  const center = scale(
    face.reduce<Vec3>((sum, index) => [
      sum[0] + vertices[index][0],
      sum[1] + vertices[index][1],
      sum[2] + vertices[index][2],
    ], [0, 0, 0]),
    1 / face.length,
  );
  const first = vertices[face[0]];
  const normal = normalize(cross(sub(vertices[face[1]], first), sub(vertices[face[2]], first)));
  return dot(normal, center) >= 0 ? normal : scale(normal, -1);
};

/**
 * Numbers the faces from the top down, so that opposite faces add up to faceCount + 1
 * whenever the solid has opposite faces.
 */
const numberFaces = (vertices: Vec3[], faces: number[][]): number[] => {
  const normals = faces.map((face) => faceNormal(vertices, face));
  const order = normals
    .map((normal, index) => ({ index, normal }))
    .sort((a, b) => (
      (b.normal[2] - a.normal[2]) || (Math.atan2(a.normal[1], a.normal[0]) - Math.atan2(b.normal[1], b.normal[0]))
    ))
    .map(({ index }) => index);

  const numbers = new Array<number>(faces.length).fill(0);
  let next = 1;
  order.forEach((index) => {
    if (numbers[index]) return;
    numbers[index] = next;
    next += 1;

    const opposite = normals.findIndex((normal, other) => (
      other !== index && !numbers[other] && dot(normal, normals[index]) < -1 + 1e-6
    ));
    if (opposite >= 0) numbers[opposite] = faces.length + 1 - numbers[index];
  });

  return numbers;
};

const finalizeSolid = (
  faceCount: number,
  raw: { vertices: Vec3[]; faces: number[][] },
): DiceSolid => {
  const radius = Math.max(...raw.vertices.map(length));
  const vertices = raw.vertices.map((vertex) => scale(vertex, 1 / radius));
  const faces = raw.faces.map((face) => {
    const normal = faceNormal(vertices, face);
    const first = vertices[face[0]];
    const winding = dot(cross(sub(vertices[face[1]], first), sub(vertices[face[2]], first)), normal);
    return winding >= 0 ? [...face] : [...face].reverse();
  });
  const numbers = numberFaces(vertices, faces);

  return { faceCount, vertices, faces: faces.map((face, index) => [...face, numbers[index]]) };
};

const solidCache = new Map<number, DiceSolid>();

export const isExtraDiceShapeSupported = (faces: number): boolean => (
  faces in ARCHIMEDEAN_VERTICES || isTrapezohedronFaceCount(faces)
);

export const getDiceSolid = (faceCount: number): DiceSolid | null => {
  if (!isExtraDiceShapeSupported(faceCount)) return null;

  const cached = solidCache.get(faceCount);
  if (cached) return cached;

  const raw = faceCount in ARCHIMEDEAN_VERTICES
    ? buildDual(ARCHIMEDEAN_VERTICES[faceCount]())
    : buildTrapezohedron(faceCount);
  const solid = finalizeSolid(faceCount, raw);
  solidCache.set(faceCount, solid);
  return solid;
};

/** Fraction of the label texture that the digits of a face number cover (see the library's text drawing). */
const TEXT_HEIGHT_RATIO = 0.32;
const TEXT_DIGIT_WIDTH_RATIO = 0.25;
/** How much of the face's inscribed circle the label may fill. */
const TEXT_FILL = 0.92;

const polygonCenter = (points: [number, number][]): { center: [number, number]; radius: number } => {
  const inradiusAt = (x: number, y: number) => {
    let nearest = Infinity;
    for (let i = 0; i < points.length; i += 1) {
      const [ax, ay] = points[i];
      const [bx, by] = points[(i + 1) % points.length];
      const edgeLength = Math.hypot(bx - ax, by - ay);
      nearest = Math.min(nearest, ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / edgeLength);
    }
    return nearest;
  };

  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  let minX = Math.min(...xs);
  let maxX = Math.max(...xs);
  let minY = Math.min(...ys);
  let maxY = Math.max(...ys);
  let best: [number, number] = [(minX + maxX) / 2, (minY + maxY) / 2];
  let bestRadius = inradiusAt(best[0], best[1]);

  for (let pass = 0; pass < 5; pass += 1) {
    const samples = 14;
    for (let i = 0; i <= samples; i += 1) {
      for (let j = 0; j <= samples; j += 1) {
        const x = minX + ((maxX - minX) * i) / samples;
        const y = minY + ((maxY - minY) * j) / samples;
        const radius = inradiusAt(x, y);
        if (radius > bestRadius) {
          bestRadius = radius;
          best = [x, y];
        }
      }
    }
    const halfWidth = (maxX - minX) / 4;
    const halfHeight = (maxY - minY) / 4;
    minX = best[0] - halfWidth;
    maxX = best[0] + halfWidth;
    minY = best[1] - halfHeight;
    maxY = best[1] + halfHeight;
  }

  return { center: best, radius: bestRadius };
};

/**
 * Texture coordinates (u, v per vertex) that put the face label at the centre of the face,
 * upright along the face's longest direction and sized to fit inside the face.
 */
export const computeFaceUvs = (positions: Vec3[], digits: number): [number, number][] => {
  const normal = faceNormal(positions, positions.map((_, index) => index));
  const centroid = scale(
    positions.reduce<Vec3>((sum, point) => [sum[0] + point[0], sum[1] + point[1], sum[2] + point[2]], [0, 0, 0]),
    1 / positions.length,
  );
  const seed: Vec3 = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const axisX = normalize(cross(normal, seed));
  const axisY = cross(normal, axisX);
  const flat = positions.map((point): [number, number] => {
    const offset = sub(point, centroid);
    return [dot(offset, axisX), dot(offset, axisY)];
  });

  const { center, radius } = polygonCenter(flat);
  const distances = flat.map(([x, y]) => Math.hypot(x - center[0], y - center[1]));
  const farthest = Math.max(...distances);
  // Among equally far corners, point the text towards the one that is highest on the die.
  const tip = positions
    .map((point, index) => ({ point, index }))
    .filter(({ index }) => farthest - distances[index] < 1e-6 * Math.max(1, farthest))
    .sort((a, b) => (b.point[2] - a.point[2]) || (b.point[0] - a.point[0]) || (b.point[1] - a.point[1]))[0].index;

  const upX = flat[tip][0] - center[0];
  const upY = flat[tip][1] - center[1];
  const upLength = Math.hypot(upX, upY) || 1;
  const up: [number, number] = [upX / upLength, upY / upLength];
  const right: [number, number] = [up[1], -up[0]];

  const textWidth = TEXT_DIGIT_WIDTH_RATIO * digits;
  const textDiagonal = Math.hypot(textWidth, TEXT_HEIGHT_RATIO);
  const textureSize = (2 * radius * TEXT_FILL) / textDiagonal;

  return flat.map(([x, y]): [number, number] => {
    const dx = x - center[0];
    const dy = y - center[1];
    return [
      0.5 + (dx * right[0] + dy * right[1]) / textureSize,
      0.5 + (dx * up[0] + dy * up[1]) / textureSize,
    ];
  });
};
