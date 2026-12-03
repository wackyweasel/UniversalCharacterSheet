import type DiceBox from '@3d-dice/dice-box-threejs';
import { EXTRA_DICE_FACE_COUNTS, computeFaceUvs, getDiceSolid, isExtraDiceShapeSupported } from '../utils/extraDiceShapes';

interface Vector {
  x: number;
  y: number;
  z: number;
}

type VectorConstructor = new (x: number, y: number, z: number) => Vector;

interface BufferGeometryLike {
  getAttribute(name: string): { array: Float32Array };
  cannon_shape?: unknown;
  name?: string;
}

interface ConvexShapeTemplate {
  constructor: new (shape: { vertices: unknown[]; faces: number[][] }) => unknown;
  vertices: { constructor: new (x: number, y: number, z: number) => unknown }[];
}

interface DefinitionLike {
  shape: string;
  type: string;
  labels: unknown[];
  normals: unknown[];
  valueMap: unknown[];
  values: number[];
  scale: number;
  mass: number;
  inertia: number;
  setLabels(labels: string[]): void;
  setValues(minimum: number, maximum: number): void;
}

interface DiceFactoryInternals {
  constructor: { dice: Record<string, DefinitionLike> };
  get(type: string): DefinitionLike | null;
  createGeometry(shape: string, scale: number, asPhysicsShape?: boolean): BufferGeometryLike | null;
  chamfer_geom(vectors: Vector[], faces: number[][], chamfer: number): { vectors: Vector[]; faces: number[][] };
  make_geom(vectors: Vector[], faces: number[][], scale: number, margin: number, rotation: number): BufferGeometryLike;
  calc_texture_size(size: number): number;
  createMaterials(definition: DefinitionLike, ...rest: unknown[]): unknown;
}

/** Scale of the faces towards their centre; it leaves a visible bevel along every edge. */
const CHAMFER = 0.95;
const DIE_SCALE = 1;
const DIE_MASS = 400;
const DIE_INERTIA = 6;

const installedFactories = new WeakSet<object>();

const shapeFaceCount = (shape: string | undefined): number | null => {
  const match = shape ? /^d(\d+)$/.exec(shape) : null;
  const faces = match ? Number(match[1]) : NaN;
  return isExtraDiceShapeSupported(faces) ? faces : null;
};

/** Every face gets its own texture, so dice with many faces use smaller ones to keep memory reasonable. */
const textureShrinkFor = (faces: number) => {
  if (faces <= 30) return 1;
  if (faces <= 60) return 2;
  return 4;
};

interface QuaternionLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

interface CoinLike {
  shape?: string;
  notation: { type: string };
  body: { quaternion: QuaternionLike };
  resultReason: string;
  getFaceValue: () => { value: number; label: unknown; reason: string };
}

/**
 * The library reads a coin's result from face normals that only exist for polyhedra, so it reports the same side
 * whatever the coin shows. This reads the side that points up (+z) from the coin's orientation instead.
 */
export const installCoinResultFix = (diceBox: DiceBox) => {
  const factory = diceBox.DiceFactory as unknown as DiceFactoryInternals & {
    create(type: string, ...rest: unknown[]): CoinLike | null;
  };
  const create = factory.create.bind(factory);
  factory.create = (type, ...rest) => {
    const die = create(type, ...rest);
    if (die?.shape !== 'd2') return die;

    die.getFaceValue = function getCoinFaceValue(this: CoinLike) {
      const { x, y, z, w } = this.body.quaternion;
      // The z component of the coin's axis (local +y), which points out of the first face's cap.
      const capIndex = 2 * (y * z + w * x) >= 0 ? 0 : 1;
      const definition = factory.constructor.dice[this.notation.type];
      return {
        value: definition.values[capIndex % definition.values.length],
        label: definition.labels[capIndex + 1],
        reason: this.resultReason,
      };
    };
    return die;
  };
};

/** A copy of `template` that can be given its own labels without touching the library's shared arrays. */
export const cloneDieDefinition = <T extends object>(template: T): T => (
  Object.assign(Object.create(Object.getPrototypeOf(template)), template, {
    labels: [],
    normals: [],
    valueMap: [],
    values: [],
  })
);

const buildGeometry = (
  factory: DiceFactoryInternals,
  Vec: VectorConstructor,
  physicsTemplate: ConvexShapeTemplate,
  faceCount: number,
  scale: number,
): BufferGeometryLike | null => {
  const solid = getDiceSolid(faceCount);
  if (!solid) return null;

  const vectors = solid.vertices.map(([x, y, z]) => new Vec(x, y, z));
  const chamfered = factory.chamfer_geom(vectors, solid.faces, CHAMFER);
  const geometry = factory.make_geom(chamfered.vectors, chamfered.faces, scale, 0, 0);

  // make_geom maps every face onto a regular polygon, which would stretch the numbers on kites and long triangles.
  const uv = geometry.getAttribute('uv').array;
  let vertexOffset = 0;
  chamfered.faces.forEach((face, faceIndex) => {
    const corners = face.length - 1;
    if (faceIndex < solid.faces.length) {
      const points = face.slice(0, -1).map((index): [number, number, number] => {
        const vector = chamfered.vectors[index];
        return [vector.x, vector.y, vector.z];
      });
      const faceUvs = computeFaceUvs(points, String(solid.faces[faceIndex][corners]).length);
      for (let triangle = 0; triangle < corners - 2; triangle += 1) {
        [0, triangle + 1, triangle + 2].forEach((corner, slot) => {
          const target = (vertexOffset + triangle * 3 + slot) * 2;
          uv[target] = faceUvs[corner][0];
          uv[target + 1] = faceUvs[corner][1];
        });
      }
    }
    vertexOffset += (corners - 2) * 3;
  });

  const PhysicsShape = physicsTemplate.constructor;
  const PhysicsVector = physicsTemplate.vertices[0].constructor;
  geometry.cannon_shape = new PhysicsShape({
    vertices: solid.vertices.map(([x, y, z]) => new PhysicsVector(x * scale, y * scale, z * scale)),
    faces: solid.faces.map((face) => face.slice(0, -1)),
  });
  geometry.name = `d${faceCount}`;
  return geometry;
};

/**
 * Teaches a dice box the extra shapes from `utils/extraDiceShapes`: Catalan solids for d24, d30, d48, d60 and d120,
 * and trapezohedra for the other even counts from d14 up.
 */
export const installExtraDiceShapes = (diceBox: DiceBox) => {
  const factory = diceBox.DiceFactory as unknown as DiceFactoryInternals;
  if (installedFactories.has(factory)) return;

  const standardDefinition = factory.get('d20');
  const Vec = (diceBox.camera as { position: { constructor: VectorConstructor } } | undefined)?.position.constructor;
  const physicsTemplate = factory.createGeometry('d6', 1, true) as unknown as ConvexShapeTemplate | null;
  if (!standardDefinition || !Vec || !physicsTemplate) return;
  installedFactories.add(factory);

  EXTRA_DICE_FACE_COUNTS.forEach((faces) => {
    const type = `d${faces}`;
    if (factory.constructor.dice[type]) return;

    const definition = cloneDieDefinition(standardDefinition);
    definition.type = type;
    definition.shape = type;
    definition.scale = DIE_SCALE;
    definition.mass = DIE_MASS;
    definition.inertia = DIE_INERTIA;
    definition.setLabels(Array.from({ length: faces }, (_, index) => String(index + 1)));
    definition.setValues(1, faces);
    factory.constructor.dice[type] = definition;
  });

  const createGeometry = factory.createGeometry.bind(factory);
  factory.createGeometry = (shape, scale, asPhysicsShape) => {
    const faceCount = shapeFaceCount(shape);
    if (faceCount === null || asPhysicsShape) return createGeometry(shape, scale, asPhysicsShape);
    return buildGeometry(factory, Vec, physicsTemplate, faceCount, scale);
  };

  const calcTextureSize = factory.calc_texture_size.bind(factory);
  const createMaterials = factory.createMaterials.bind(factory);
  let textureShrink = 1;
  factory.calc_texture_size = (size) => Math.max(16, calcTextureSize(size) / textureShrink);
  factory.createMaterials = (definition, ...rest) => {
    const faceCount = shapeFaceCount(definition.shape);
    textureShrink = faceCount === null ? 1 : textureShrinkFor(faceCount);
    try {
      return createMaterials(definition, ...rest);
    } finally {
      textureShrink = 1;
    }
  };
};
