import type { Character, GridMapGridType, GridMapPoint, GridMapTemplate, GridMapTemplateShape, GridMapToken, GridMapWall } from '../types';
import { SQUARE_TOKEN_CELLS } from './gridMapTokens';

export const DEFAULT_VISION_RADIUS = 6;

export const AOE_SHAPE_LABELS: Record<GridMapTemplateShape, string> = {
  circle: 'Circle',
  cone: 'Cone',
  line: 'Line',
  cube: 'Cube',
};

export const AOE_COLORS = [
  '#ef4444', // Fire / Red
  '#f97316', // Orange
  '#eab308', // Radiant / Gold
  '#22c55e', // Acid / Poison
  '#0ea5e9', // Frost / Blue
  '#8b5cf6', // Arcane / Purple
];

export function fogCellKey(column: number, row: number): string {
  return `${Math.floor(column)},${Math.floor(row)}`;
}

export function parseFogCellKey(key: string): GridMapPoint | null {
  const parts = key.split(',');
  if (parts.length !== 2) return null;
  const column = Number(parts[0]);
  const row = Number(parts[1]);
  if (!Number.isInteger(column) || !Number.isInteger(row) || column < 0 || row < 0) return null;
  return { column, row };
}

export function isCellFogged(
  column: number,
  row: number,
  fogEnabled: boolean,
  defaultHidden: boolean,
  toggledCells: ReadonlySet<string>,
): boolean {
  if (!fogEnabled) return false;
  const inSet = toggledCells.has(fogCellKey(column, row));
  return defaultHidden ? !inSet : inSet;
}

export function collectFogBrushCells(center: GridMapPoint, radiusCells: number): GridMapPoint[] {
  const r = Math.max(0, Math.floor(radiusCells));
  const cells: GridMapPoint[] = [];
  for (let row = Math.max(0, center.row - r); row <= center.row + r; row += 1) {
    for (let column = Math.max(0, center.column - r); column <= center.column + r; column += 1) {
      if (r === 0 || Math.hypot(column - center.column, row - center.row) <= r + 0.35) {
        cells.push({ column, row });
      }
    }
  }
  return cells;
}

export function collectFogRectCells(start: GridMapPoint, end: GridMapPoint): GridMapPoint[] {
  const minCol = Math.max(0, Math.min(Math.floor(start.column), Math.floor(end.column)));
  const maxCol = Math.max(0, Math.max(Math.floor(start.column), Math.floor(end.column)));
  const minRow = Math.max(0, Math.min(Math.floor(start.row), Math.floor(end.row)));
  const maxRow = Math.max(0, Math.max(Math.floor(start.row), Math.floor(end.row)));
  const cells: GridMapPoint[] = [];
  for (let row = minRow; row <= maxRow; row += 1) {
    for (let column = minCol; column <= maxCol; column += 1) {
      cells.push({ column, row });
    }
  }
  return cells;
}

/**
 * Updates the toggled fog cell list for a reveal or hide paint operation.
 * When `defaultHidden` is true, `existingCells` stores revealed cells; when false, it stores hidden cells.
 */
export function applyFogCells(
  existingCells: readonly string[],
  targetCells: readonly GridMapPoint[],
  defaultHidden: boolean,
  action: 'reveal' | 'hide',
): string[] {
  const set = new Set(existingCells);
  const shouldBeInSet = defaultHidden ? action === 'reveal' : action === 'hide';
  for (const cell of targetCells) {
    if (cell.column < 0 || cell.row < 0) continue;
    const key = fogCellKey(cell.column, cell.row);
    if (shouldBeInSet) set.add(key);
    else set.delete(key);
  }
  return [...set];
}

/** True when every cell occupied by a token is covered by Fog of War. */
export function isTokenHiddenByFog(
  token: GridMapToken,
  fogEnabled: boolean,
  defaultHidden: boolean,
  toggledCells: ReadonlySet<string>,
  gridType: GridMapGridType,
): boolean {
  if (!fogEnabled) return false;
  if (gridType === 'hex' || !token.size || token.size === 'tiny' || token.size === 'medium') {
    const col = gridType === 'free' ? Math.max(0, Math.floor(token.column + 0.5)) : token.column;
    const row = gridType === 'free' ? Math.max(0, Math.floor(token.row + 0.5)) : token.row;
    return isCellFogged(col, row, fogEnabled, defaultHidden, toggledCells);
  }
  const span = Math.max(1, Math.round(Math.sqrt(SQUARE_TOKEN_CELLS[token.size])));
  for (let r = 0; r < span; r += 1) {
    for (let c = 0; c < span; c += 1) {
      if (!isCellFogged(token.column + c, token.row + r, fogEnabled, defaultHidden, toggledCells)) {
        return false;
      }
    }
  }
  return true;
}

function cellCenterInGridUnits(cell: GridMapPoint, gridType: GridMapGridType): { x: number; y: number } {
  if (gridType !== 'hex') {
    return { x: cell.column + 0.5, y: cell.row + 0.5 };
  }
  const hexRadius = 1 / Math.sqrt(3);
  const hexVerticalSpacing = hexRadius * 1.5;
  const row = Math.round(cell.row);
  return {
    x: cell.column + 0.5 + (row % 2 === 0 ? 0 : 0.5),
    y: hexRadius + row * hexVerticalSpacing,
  };
}

function distancePointToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Computes all non-negative grid cells whose centers fall inside an AoE template. */
export function getTemplateAffectedCells(
  template: Pick<GridMapTemplate, 'shape' | 'origin' | 'target' | 'lineWidthCells'>,
  gridType: GridMapGridType,
): GridMapPoint[] {
  if (gridType === 'free') return [];
  const ox = template.origin.column;
  const oy = template.origin.row;
  const tx = template.target.column;
  const ty = template.target.row;
  const dx = tx - ox;
  const dy = ty - oy;
  const radius = Math.hypot(dx, dy);
  if (radius < 0.05) return [];

  const maxSpan = Math.min(40, Math.ceil(radius) + 3);
  const minCol = Math.max(0, Math.floor(Math.min(ox, tx) - maxSpan));
  const maxCol = Math.max(0, Math.ceil(Math.max(ox, tx) + maxSpan));
  const minRow = Math.max(0, Math.floor(Math.min(oy, ty) - maxSpan));
  const maxRow = Math.max(0, Math.ceil(Math.max(oy, ty) + maxSpan));

  const cells: GridMapPoint[] = [];

  if (template.shape === 'circle') {
    for (let row = minRow; row <= maxRow; row += 1) {
      for (let column = minCol; column <= maxCol; column += 1) {
        const center = cellCenterInGridUnits({ column, row }, gridType);
        if (Math.hypot(center.x - ox, center.y - oy) <= radius + 0.05) {
          cells.push({ column, row });
        }
      }
    }
    return cells;
  }

  if (template.shape === 'cone') {
    // Standard 53.13 deg (D&D 5e width == length) / ~60 deg TTRPG cone half-angle (~28 deg).
    const halfAngle = Math.atan(0.5);
    const dirAngle = Math.atan2(dy, dx);
    for (let row = minRow; row <= maxRow; row += 1) {
      for (let column = minCol; column <= maxCol; column += 1) {
        const center = cellCenterInGridUnits({ column, row }, gridType);
        const dist = Math.hypot(center.x - ox, center.y - oy);
        if (dist <= 0.01 || dist > radius + 0.05) continue;
        const angleDiff = Math.abs(normalizeAngle(Math.atan2(center.y - oy, center.x - ox) - dirAngle));
        if (angleDiff <= halfAngle + 0.04) {
          cells.push({ column, row });
        }
      }
    }
    return cells;
  }

  if (template.shape === 'line') {
    const length = radius;
    const ux = dx / length;
    const uy = dy / length;
    const halfWidth = Math.max(0.5, (template.lineWidthCells ?? 1) / 2);
    for (let row = minRow; row <= maxRow; row += 1) {
      for (let column = minCol; column <= maxCol; column += 1) {
        const center = cellCenterInGridUnits({ column, row }, gridType);
        const rx = center.x - ox;
        const ry = center.y - oy;
        const along = rx * ux + ry * uy;
        const perp = Math.abs(-rx * uy + ry * ux);
        if (along >= -0.02 && along <= length + 0.02 && perp <= halfWidth + 0.02) {
          cells.push({ column, row });
        }
      }
    }
    return cells;
  }

  // Cube / square anchored from origin to target corner.
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  const sx = dx >= 0 ? ox : ox - side;
  const sy = dy >= 0 ? oy : oy - side;
  for (let row = Math.max(0, Math.floor(sy) - 1); row <= Math.ceil(sy + side) + 1; row += 1) {
    for (let column = Math.max(0, Math.floor(sx) - 1); column <= Math.ceil(sx + side) + 1; column += 1) {
      const center = cellCenterInGridUnits({ column, row }, gridType);
      if (center.x >= sx - 0.02 && center.x <= sx + side + 0.02 && center.y >= sy - 0.02 && center.y <= sy + side + 0.02) {
        cells.push({ column, row });
      }
    }
  }
  return cells;
}

export function getTemplateDistanceLabel(
  template: Pick<GridMapTemplate, 'shape' | 'origin' | 'target' | 'lineWidthCells'>,
  cellDistance: number,
  distanceUnit: string,
  gridType: GridMapGridType,
): string {
  const unit = distanceUnit.trim() || 'ft';
  const step = Math.max(0.1, cellDistance);
  const dx = template.target.column - template.origin.column;
  const dy = template.target.row - template.origin.row;
  const raw = template.shape === 'cube'
    ? Math.max(Math.abs(dx), Math.abs(dy)) * step
    : Math.hypot(dx, dy) * step;
  const formatted = `${Math.round(raw * 10) / 10} ${unit}`;
  const kindWord = template.shape === 'circle'
    ? 'radius'
    : template.shape === 'cone'
      ? 'cone'
      : template.shape === 'line'
        ? 'line'
        : 'cube';
  if (gridType === 'free') return `${formatted} ${kindWord}`;
  const affectedCount = getTemplateAffectedCells(template, gridType).length;
  return `${formatted} ${kindWord} · ${affectedCount} ${affectedCount === 1 ? 'cell' : 'cells'}`;
}

/** Hit-tests a pinned AoE template in world pixel coordinates for erasing. */
export function hitTestTemplate(
  template: GridMapTemplate,
  worldPoint: { x: number; y: number },
  gridSize: number,
): boolean {
  const ox = template.origin.column * gridSize;
  const oy = template.origin.row * gridSize;
  const tx = template.target.column * gridSize;
  const ty = template.target.row * gridSize;
  const px = worldPoint.x;
  const py = worldPoint.y;

  if (Math.hypot(px - ox, py - oy) <= 10 || Math.hypot(px - tx, py - ty) <= 10) return true;

  if (template.shape === 'circle') {
    return Math.hypot(px - ox, py - oy) <= Math.hypot(tx - ox, ty - oy);
  }
  if (template.shape === 'line') {
    const halfWidth = Math.max(0.5, (template.lineWidthCells ?? 1) / 2) * gridSize;
    return distancePointToSegment(px, py, ox, oy, tx, ty) <= halfWidth;
  }
  if (template.shape === 'cone') {
    const radius = Math.hypot(tx - ox, ty - oy);
    const dist = Math.hypot(px - ox, py - oy);
    if (dist > radius) return false;
    const angleDiff = Math.abs(normalizeAngle(Math.atan2(py - oy, px - ox) - Math.atan2(ty - oy, tx - ox)));
    return angleDiff <= Math.atan(0.5);
  }
  const side = Math.max(Math.abs(tx - ox), Math.abs(ty - oy));
  const sx = tx >= ox ? ox : ox - side;
  const sy = ty >= oy ? oy : oy - side;
  return px >= sx && px <= sx + side && py >= sy && py <= sy + side;
}

export interface GridCalibrationInput {
  /** Top-left corner of the user's calibration box in world pixels. */
  boxLeftPx: number;
  boxTopPx: number;
  /** Dimensions of the user's calibration box in world pixels. */
  boxWidthPx: number;
  boxHeightPx: number;
  /** How many printed grid cells the calibration box spans horizontally and vertically (e.g. 3 x 3). */
  cellsX: number;
  cellsY: number;
  currentWidthCells: number;
  currentOffsetX: number;
  currentOffsetY: number;
  gridSize: number;
}

export interface GridCalibrationResult {
  gridMapBackgroundWidthCells: number;
  gridMapBackgroundOffsetX: number;
  gridMapBackgroundOffsetY: number;
}

/**
 * Computes the background image scale (in cells) and X/Y cell offsets so that a user-drawn
 * calibration box covering `cellsX × cellsY` squares of a battlemap image aligns with UCS's grid lines.
 */
export function computeCalibratedBackground(input: GridCalibrationInput): GridCalibrationResult | null {
  const {
    boxLeftPx,
    boxTopPx,
    boxWidthPx,
    boxHeightPx,
    cellsX,
    cellsY,
    currentWidthCells,
    currentOffsetX,
    currentOffsetY,
    gridSize,
  } = input;

  if (boxWidthPx < 8 || boxHeightPx < 8 || cellsX <= 0 || cellsY <= 0 || gridSize <= 0 || currentWidthCells <= 0) {
    return null;
  }

  // Measured cell pixel size on the currently rendered background image.
  const measuredCellPxX = boxWidthPx / cellsX;
  const measuredCellPxY = boxHeightPx / cellsY;
  const measuredCellPx = (measuredCellPxX + measuredCellPxY) / 2;
  const scaleFactor = gridSize / measuredCellPx;

  const newWidthCells = Math.max(2, Math.min(200, Math.round(currentWidthCells * scaleFactor * 20) / 20));
  const actualScale = newWidthCells / currentWidthCells;

  // Keep the calibration box's top-left corner snapped onto the nearest integer grid intersection.
  const imgLeftPx = currentOffsetX * gridSize;
  const imgTopPx = currentOffsetY * gridSize;
  const scaledBoxRelX = (boxLeftPx - imgLeftPx) * actualScale;
  const scaledBoxRelY = (boxTopPx - imgTopPx) * actualScale;

  const targetCornerCol = Math.max(0, Math.round(boxLeftPx / gridSize));
  const targetCornerRow = Math.max(0, Math.round(boxTopPx / gridSize));

  const newOffsetX = Math.round(((targetCornerCol * gridSize - scaledBoxRelX) / gridSize) * 100) / 100;
  const newOffsetY = Math.round(((targetCornerRow * gridSize - scaledBoxRelY) / gridSize) * 100) / 100;

  return {
    gridMapBackgroundWidthCells: newWidthCells,
    gridMapBackgroundOffsetX: newOffsetX,
    gridMapBackgroundOffsetY: newOffsetY,
  };
}

export interface InitiativeLinkSummary {
  activeNames: Set<string>;
  allNames: string[];
}

/** Collects active turn names and all encounter/pool names from Initiative Tracker widgets on a character. */
export function collectInitiativeSummary(character: Character | undefined): InitiativeLinkSummary {
  const activeNames = new Set<string>();
  const allNamesSet = new Set<string>();
  if (!character) return { activeNames, allNames: [] };

  for (const sheet of character.sheets) {
    for (const widget of sheet.widgets) {
      if (widget.type !== 'INITIATIVE_TRACKER') continue;
      const encounter = widget.data.initiativeEncounter ?? [];
      const currentIndex = widget.data.initiativeCurrentIndex ?? 0;
      const activeEntry = encounter[currentIndex];
      if (activeEntry?.name?.trim()) {
        activeNames.add(activeEntry.name.trim().toLowerCase());
      }
      for (const entry of encounter) {
        if (entry.name?.trim()) allNamesSet.add(entry.name.trim());
      }
      for (const entry of widget.data.initiativePool ?? []) {
        if (entry.name?.trim()) allNamesSet.add(entry.name.trim());
      }
    }
  }

  return { activeNames, allNames: [...allNamesSet].sort((a, b) => a.localeCompare(b)) };
}

/** True when a Grid Map token matches the currently active turn in any Initiative Tracker on the character. */
export function isTokenActiveTurn(token: GridMapToken, activeNames: ReadonlySet<string>): boolean {
  if (activeNames.size === 0) return false;
  const linked = token.linkedInitiativeName?.trim().toLowerCase();
  if (linked && activeNames.has(linked)) return true;
  const name = token.name.trim().toLowerCase();
  return Boolean(name && activeNames.has(name));
}

interface Vec2 {
  x: number;
  y: number;
}

const EPS = 1e-6;

/** Returns true if segment A->B is blocked by wall segment C->D (inclusive of wall endpoints to prevent diagonal corner leaks). */
export function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const minAx = Math.min(a.x, b.x) - EPS;
  const maxAx = Math.max(a.x, b.x) + EPS;
  const minAy = Math.min(a.y, b.y) - EPS;
  const maxAy = Math.max(a.y, b.y) + EPS;
  if (Math.max(c.x, d.x) < minAx || Math.min(c.x, d.x) > maxAx || Math.max(c.y, d.y) < minAy || Math.min(c.y, d.y) > maxAy) {
    return false;
  }

  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denom = rx * sy - ry * sx;

  if (Math.abs(denom) < 1e-9) {
    // Parallel; check collinear overlap.
    const cross = (c.x - a.x) * ry - (c.y - a.y) * rx;
    if (Math.abs(cross) > EPS) return false;
    const lenSq = rx * rx + ry * ry;
    if (lenSq < 1e-9) return false;
    const t0 = ((c.x - a.x) * rx + (c.y - a.y) * ry) / lenSq;
    const t1 = ((d.x - a.x) * rx + (d.y - a.y) * ry) / lenSq;
    return Math.max(Math.min(t0, t1), EPS) < Math.min(Math.max(t0, t1), 1 - EPS);
  }

  const qpx = c.x - a.x;
  const qpy = c.y - a.y;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;
  return t > EPS && t < 1 - EPS && u >= -EPS && u <= 1 + EPS;
}

/** True when the ray from `from` to `to` (in grid cell coordinates) does not intersect any blocking wall or closed door. */
export function hasLineOfSight(from: Vec2, to: Vec2, walls: readonly GridMapWall[]): boolean {
  for (let i = 0; i < walls.length; i += 1) {
    const wall = walls[i];
    if (wall.kind === 'door' && wall.isOpen) continue;
    if (
      segmentsIntersect(
        from,
        to,
        { x: wall.start.column, y: wall.start.row },
        { x: wall.end.column, y: wall.end.row },
      )
    ) {
      return false;
    }
  }
  return true;
}

/** Builds 4 wall segments forming an axis-aligned rectangle between two grid intersections. */
export function buildRectangleWalls(
  start: GridMapPoint,
  end: GridMapPoint,
  makeId: () => string,
): GridMapWall[] {
  const minCol = Math.min(start.column, end.column);
  const maxCol = Math.max(start.column, end.column);
  const minRow = Math.min(start.row, end.row);
  const maxRow = Math.max(start.row, end.row);
  if (maxCol - minCol < 0.05 || maxRow - minRow < 0.05) return [];

  const tl = { column: minCol, row: minRow };
  const tr = { column: maxCol, row: minRow };
  const br = { column: maxCol, row: maxRow };
  const bl = { column: minCol, row: maxRow };
  return [
    { id: makeId(), start: tl, end: tr, kind: 'wall' },
    { id: makeId(), start: tr, end: br, kind: 'wall' },
    { id: makeId(), start: br, end: bl, kind: 'wall' },
    { id: makeId(), start: bl, end: tl, kind: 'wall' },
  ];
}

/** Builds a closed polygon of wall segments approximating a circle centered at `center` reaching `edge`. */
export function buildCircleWalls(
  center: GridMapPoint,
  edge: GridMapPoint,
  makeId: () => string,
): GridMapWall[] {
  const radius = Math.hypot(edge.column - center.column, edge.row - center.row);
  if (radius < 0.35) return [];
  const segments = Math.max(12, Math.min(28, Math.round(radius * 6)));
  const points: GridMapPoint[] = [];
  for (let i = 0; i < segments; i += 1) {
    const angle = (i / segments) * Math.PI * 2;
    points.push({
      column: Math.max(0, Math.round((center.column + Math.cos(angle) * radius) * 100) / 100),
      row: Math.max(0, Math.round((center.row + Math.sin(angle) * radius) * 100) / 100),
    });
  }
  const walls: GridMapWall[] = [];
  for (let i = 0; i < segments; i += 1) {
    const start = points[i];
    const end = points[(i + 1) % segments];
    if (start.column === end.column && start.row === end.row) continue;
    walls.push({ id: makeId(), start, end, kind: 'wall' });
  }
  return walls;
}

function roundCoord(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clipLinearInterval(a: number, b: number, lo: number, hi: number): [number, number] | null {
  if (Math.abs(b) < 1e-9) {
    return a >= lo && a <= hi ? [0, 1] : null;
  }
  const t1 = (lo - a) / b;
  const t2 = (hi - a) / b;
  const start = Math.max(0, Math.min(t1, t2));
  const end = Math.min(1, Math.max(t1, t2));
  return start < end ? [start, end] : null;
}

/**
 * Inserts a door into an existing wall list, removing any wall portions covered by the door
 * (including gently curved/polygonal circle walls within a small perpendicular & angular margin)
 * and splitting partially covered walls into 1 or 2 remaining segments connected cleanly to the door.
 */
export function insertDoorIntoWalls(
  existingWalls: readonly GridMapWall[],
  doorStart: GridMapPoint,
  doorEnd: GridMapPoint,
  makeId: () => string,
): GridMapWall[] {
  const doorDx = doorEnd.column - doorStart.column;
  const doorDy = doorEnd.row - doorStart.row;
  const doorLen = Math.hypot(doorDx, doorDy);
  if (doorLen < 0.05) return [...existingWalls];

  // Unit tangent (dux, duy) and unit normal (nx, ny) of the door segment.
  const dux = doorDx / doorLen;
  const duy = doorDy / doorLen;
  const nx = -duy;
  const ny = dux;

  const nextWalls: GridMapWall[] = [];
  const PERP_MARGIN = 0.42;
  const MIN_ALIGN_COS = 0.7; // ~45 deg max angle difference — includes circle arcs, excludes perpendicular corners.
  const MIN_SEGMENT_LEN = 0.05;

  const snapToDoorEndpoint = (pt: GridMapPoint): GridMapPoint => {
    if (Math.hypot(pt.column - doorStart.column, pt.row - doorStart.row) <= PERP_MARGIN + 0.05) {
      return { column: roundCoord(doorStart.column), row: roundCoord(doorStart.row) };
    }
    if (Math.hypot(pt.column - doorEnd.column, pt.row - doorEnd.row) <= PERP_MARGIN + 0.05) {
      return { column: roundCoord(doorEnd.column), row: roundCoord(doorEnd.row) };
    }
    return { column: roundCoord(pt.column), row: roundCoord(pt.row) };
  };

  for (const wall of existingWalls) {
    const dx = wall.end.column - wall.start.column;
    const dy = wall.end.row - wall.start.row;
    const len = Math.hypot(dx, dy);
    if (len < MIN_SEGMENT_LEN) continue;

    const wux = dx / len;
    const wuy = dy / len;
    const absCos = Math.abs(wux * dux + wuy * duy);
    if (absCos < MIN_ALIGN_COS) {
      nextWalls.push(wall);
      continue;
    }

    // Express wall W(t) = wall.start + t * (dx, dy) in the door's local (along, perp) coordinates.
    const relStartX = wall.start.column - doorStart.column;
    const relStartY = wall.start.row - doorStart.row;
    const s0 = relStartX * dux + relStartY * duy;
    const ds = dx * dux + dy * duy;
    const p0 = relStartX * nx + relStartY * ny;
    const dp = dx * nx + dy * ny;

    const alongRange = clipLinearInterval(s0, ds, 0, doorLen);
    if (!alongRange) {
      nextWalls.push(wall);
      continue;
    }
    const perpRange = clipLinearInterval(p0, dp, -PERP_MARGIN, PERP_MARGIN);
    if (!perpRange) {
      nextWalls.push(wall);
      continue;
    }

    const cutStart = Math.max(alongRange[0], perpRange[0]);
    const cutEnd = Math.min(alongRange[1], perpRange[1]);

    if ((cutEnd - cutStart) * len <= MIN_SEGMENT_LEN) {
      nextWalls.push(wall);
      continue;
    }

    const hasBefore = cutStart * len > MIN_SEGMENT_LEN;
    const hasAfter = (1 - cutEnd) * len > MIN_SEGMENT_LEN;

    if (hasBefore) {
      const rawEnd: GridMapPoint = {
        column: wall.start.column + dx * cutStart,
        row: wall.start.row + dy * cutStart,
      };
      nextWalls.push({
        ...wall,
        end: snapToDoorEndpoint(rawEnd),
      });
    }
    if (hasAfter) {
      const rawStart: GridMapPoint = {
        column: wall.start.column + dx * cutEnd,
        row: wall.start.row + dy * cutEnd,
      };
      nextWalls.push({
        ...wall,
        id: hasBefore ? makeId() : wall.id,
        start: snapToDoorEndpoint(rawStart),
      });
    }
  }

  nextWalls.push({
    id: makeId(),
    start: doorStart,
    end: doorEnd,
    kind: 'door',
    isOpen: false,
  });

  return nextWalls;
}

function getTokenOccupiedCells(token: GridMapToken, gridType: GridMapGridType): GridMapPoint[] {
  if (gridType === 'hex' || !token.size || token.size === 'tiny' || token.size === 'medium') {
    if (gridType === 'free') {
      return [{ column: Math.max(0, Math.floor(token.column + 0.5)), row: Math.max(0, Math.floor(token.row + 0.5)) }];
    }
    return [{ column: Math.max(0, Math.floor(token.column)), row: Math.max(0, Math.floor(token.row)) }];
  }
  const span = Math.max(1, Math.round(Math.sqrt(SQUARE_TOKEN_CELLS[token.size])));
  const cells: GridMapPoint[] = [];
  for (let r = 0; r < span; r += 1) {
    for (let c = 0; c < span; c += 1) {
      cells.push({ column: Math.max(0, Math.floor(token.column + c)), row: Math.max(0, Math.floor(token.row + r)) });
    }
  }
  return cells;
}

function getTokenEyePoint(token: GridMapToken, gridType: GridMapGridType): Vec2 {
  if (gridType === 'hex' || !token.size || token.size === 'tiny' || token.size === 'medium') {
    return cellCenterInGridUnits(token, gridType);
  }
  const span = Math.max(1, Math.round(Math.sqrt(SQUARE_TOKEN_CELLS[token.size])));
  return { x: token.column + span / 2, y: token.row + span / 2 };
}

/**
 * Computes all grid cell keys (`"col,row"`) currently visible from a single token,
 * respecting its `visionRadius` and blocking `walls`.
 */
export function computeTokenVisibleCells(
  token: GridMapToken,
  walls: readonly GridMapWall[],
  gridType: GridMapGridType,
  defaultVisionRadius = DEFAULT_VISION_RADIUS,
): Set<string> {
  const visible = new Set<string>();
  const radius = token.visionRadius !== undefined ? token.visionRadius : defaultVisionRadius;
  const occupied = getTokenOccupiedCells(token, gridType);
  for (const cell of occupied) {
    visible.add(fogCellKey(cell.column, cell.row));
  }
  if (radius <= 0) return visible;

  const eye = getTokenEyePoint(token, gridType);
  const clampedRadius = Math.min(30, radius);
  const minCol = Math.max(0, Math.floor(eye.x - clampedRadius - 1));
  const maxCol = Math.ceil(eye.x + clampedRadius + 1);
  const minRow = Math.max(0, Math.floor(eye.y - clampedRadius - 1));
  const maxRow = Math.ceil(eye.y + clampedRadius + 1);
  const inset = 0.26;

  for (let row = minRow; row <= maxRow; row += 1) {
    for (let column = minCol; column <= maxCol; column += 1) {
      const key = fogCellKey(column, row);
      if (visible.has(key)) continue;
      const center = cellCenterInGridUnits({ column, row }, gridType);
      const dist = Math.hypot(center.x - eye.x, center.y - eye.y);
      if (dist > clampedRadius + 0.35) continue;

      if (walls.length === 0) {
        visible.add(key);
        continue;
      }

      if (hasLineOfSight(eye, center, walls)) {
        visible.add(key);
        continue;
      }

      // Corner-peek sampling: require at least 2 of 4 inset points clear so doorways feel smooth without leaking through walls.
      let clearSamples = 0;
      const samples: Vec2[] = [
        { x: center.x - inset, y: center.y - inset },
        { x: center.x + inset, y: center.y - inset },
        { x: center.x - inset, y: center.y + inset },
        { x: center.x + inset, y: center.y + inset },
      ];
      for (const sample of samples) {
        if (hasLineOfSight(eye, sample, walls)) {
          clearSamples += 1;
          if (clearSamples >= 2) {
            visible.add(key);
            break;
          }
        }
      }
    }
  }

  return visible;
}

/** Stable key for a token's explored-fog bucket (`participantId` if linked, else `token:<id>`). */
export function getTokenVisionOwnerKey(token: GridMapToken): string {
  return token.linkedParticipantId ? token.linkedParticipantId : `token:${token.id}`;
}

export interface ViewerVisionResult {
  visibleCells: Set<string>;
  observerTokenIds: Set<string>;
}

/**
 * Computes active Line-of-Sight for a specific viewer:
 * - `viewerKey = "token:<tokenId>"` -> views from that single token
 * - `viewerKey = "<participantId>"` -> views from all tokens linked to that participant
 * - `viewerKey = "__all__"` -> union of all non-hidden tokens (used for GM overview exploration tint)
 * - `viewerKey = null` -> no dynamic vision (only manually revealed fog cells)
 */
export function computeViewerVision(
  tokens: readonly GridMapToken[],
  walls: readonly GridMapWall[],
  viewerKey: string | null,
  gridType: GridMapGridType,
  defaultVisionRadius = DEFAULT_VISION_RADIUS,
): ViewerVisionResult {
  const visibleCells = new Set<string>();
  const observerTokenIds = new Set<string>();
  if (!viewerKey) return { visibleCells, observerTokenIds };

  let observers: GridMapToken[];
  if (viewerKey === '__all__') {
    observers = tokens.filter((token) => !token.hidden && Boolean(token.linkedParticipantId));
  } else if (viewerKey.startsWith('token:')) {
    const tokenId = viewerKey.slice(6);
    observers = tokens.filter((token) => token.id === tokenId);
  } else {
    observers = tokens.filter((token) => token.linkedParticipantId === viewerKey);
  }

  for (const token of observers) {
    observerTokenIds.add(token.id);
    const cells = computeTokenVisibleCells(token, walls, gridType, defaultVisionRadius);
    for (const key of cells) visibleCells.add(key);
  }

  return { visibleCells, observerTokenIds };
}

/**
 * Immutably merges newly visible cell keys into `gridMapPlayerExplored[ownerKey]`.
 * Returns the exact same object reference when no new cells were added.
 */
export function mergePlayerExploredCells(
  existing: Record<string, string[]> | undefined,
  ownerKey: string,
  newlyVisible: ReadonlySet<string>,
): Record<string, string[]> | undefined {
  if (newlyVisible.size === 0) return existing;
  const currentList = existing?.[ownerKey] ?? [];
  const currentSet = new Set(currentList);
  let added = false;
  for (const key of newlyVisible) {
    if (!currentSet.has(key)) {
      currentSet.add(key);
      added = true;
    }
  }
  if (!added) return existing;
  return {
    ...(existing ?? {}),
    [ownerKey]: [...currentSet],
  };
}

export type CellVisibilityState = 'visible' | 'explored' | 'hidden';

export interface FogVisibilityOptions {
  fogEnabled: boolean;
  defaultHidden: boolean;
  manualCells: ReadonlySet<string>;
  dynamicVision: boolean;
  explorationEnabled: boolean;
  activeVisibleCells: ReadonlySet<string>;
  exploredCells: ReadonlySet<string>;
}

/** Resolves a cell's 3-state fog visibility for the active viewer. */
export function getCellVisibilityState(
  column: number,
  row: number,
  options: FogVisibilityOptions,
): CellVisibilityState {
  if (!options.fogEnabled) return 'visible';
  const key = fogCellKey(column, row);
  // Active token Line-of-Sight always reveals the cell clearly.
  if (options.dynamicVision && options.activeVisibleCells.has(key)) return 'visible';
  // Manual GM fog reveal/hide.
  const manuallyHidden = isCellFogged(column, row, true, options.defaultHidden, options.manualCells);
  if (!manuallyHidden) return 'visible';
  // Previously explored memory renders dimly (shows terrain/walls, hides enemies).
  if (options.dynamicVision && options.explorationEnabled && options.exploredCells.has(key)) return 'explored';
  return 'hidden';
}

/**
 * True when a token should be shown to a player (or GM inspecting a player's view):
 * - Observer's own token(s) are always visible.
 * - GM-hidden ambush tokens are never visible.
 * - Other tokens are visible only if at least one of their cells is currently `'visible'`
 *   (active Line-of-Sight or manually revealed by GM — NOT dim `'explored'` memory!).
 */
export function isTokenVisibleToViewer(
  token: GridMapToken,
  observerTokenIds: ReadonlySet<string>,
  options: FogVisibilityOptions,
  gridType: GridMapGridType,
): boolean {
  if (observerTokenIds.has(token.id)) return true;
  if (token.hidden) return false;
  if (!options.fogEnabled) return true;
  const occupied = getTokenOccupiedCells(token, gridType);
  return occupied.some((cell) => getCellVisibilityState(cell.column, cell.row, options) === 'visible');
}
