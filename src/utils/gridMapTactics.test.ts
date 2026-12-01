import { describe, expect, it } from 'vitest';
import type { Character, GridMapTemplate, GridMapToken, GridMapWall } from '../types';
import {
  applyFogCells,
  buildCircleWalls,
  buildRectangleWalls,
  collectFogBrushCells,
  collectFogRectCells,
  collectInitiativeSummary,
  computeCalibratedBackground,
  computeTokenVisibleCells,
  computeViewerVision,
  fogCellKey,
  getCellVisibilityState,
  getTemplateAffectedCells,
  getTemplateDistanceLabel,
  hitTestTemplate,
  insertDoorIntoWalls,
  isCellFogged,
  isTokenActiveTurn,
  isTokenHiddenByFog,
  isTokenVisibleToViewer,
  mergePlayerExploredCells,
} from './gridMapTactics';

describe('gridMapTactics', () => {
  it('manages Fog of War reveal/hide state for default-hidden and default-revealed maps', () => {
    const rect = collectFogRectCells({ column: 1, row: 1 }, { column: 2, row: 2 });
    expect(rect).toHaveLength(4);

    // Default hidden: revealing adds cells to toggled set.
    const revealed = applyFogCells([], rect, true, 'reveal');
    const revealedSet = new Set(revealed);
    expect(isCellFogged(1, 1, true, true, revealedSet)).toBe(false);
    expect(isCellFogged(5, 5, true, true, revealedSet)).toBe(true);

    // Hiding a revealed cell removes it again.
    const afterHide = applyFogCells(revealed, [{ column: 1, row: 1 }], true, 'hide');
    expect(isCellFogged(1, 1, true, true, new Set(afterHide))).toBe(true);
    expect(isCellFogged(2, 2, true, true, new Set(afterHide))).toBe(false);

    // Large token spanning 2x2 is visible if at least one of its cells is revealed.
    const largeToken: GridMapToken = { id: 't1', name: 'Ogre', color: '#dc2626', column: 1, row: 1, size: 'large' };
    expect(isTokenHiddenByFog(largeToken, true, true, new Set(afterHide), 'square')).toBe(false);
    expect(isTokenHiddenByFog(largeToken, true, true, new Set(), 'square')).toBe(true);

    // Brush collects circular neighborhood.
    expect(collectFogBrushCells({ column: 3, row: 3 }, 1).length).toBeGreaterThanOrEqual(5);
  });

  it('computes affected cells and distance labels for circle, cone, line, and cube AoE templates', () => {
    const circle: GridMapTemplate = {
      id: 'a1',
      shape: 'circle',
      origin: { column: 5, row: 5 },
      target: { column: 7, row: 5 },
      color: '#ef4444',
    };
    const circleCells = getTemplateAffectedCells(circle, 'square');
    expect(circleCells.length).toBe(12);
    expect(getTemplateDistanceLabel(circle, 5, 'ft', 'square')).toBe('10 ft radius · 12 cells');
    expect(hitTestTemplate(circle, { x: 5.5 * 32, y: 5 * 32 }, 32)).toBe(true);
    expect(hitTestTemplate(circle, { x: 12 * 32, y: 12 * 32 }, 32)).toBe(false);

    const cone: GridMapTemplate = {
      id: 'a2',
      shape: 'cone',
      origin: { column: 2, row: 5 },
      target: { column: 6, row: 5 },
      color: '#f97316',
    };
    expect(getTemplateAffectedCells(cone, 'square').length).toBeGreaterThan(4);
    expect(getTemplateDistanceLabel(cone, 5, 'ft', 'square')).toContain('20 ft cone');

    const line: GridMapTemplate = {
      id: 'a3',
      shape: 'line',
      origin: { column: 1, row: 2.5 },
      target: { column: 6, row: 2.5 },
      color: '#0ea5e9',
      lineWidthCells: 1,
    };
    expect(getTemplateAffectedCells(line, 'square').length).toBe(5);

    const cube: GridMapTemplate = {
      id: 'a4',
      shape: 'cube',
      origin: { column: 2, row: 2 },
      target: { column: 5, row: 5 },
      color: '#8b5cf6',
    };
    expect(getTemplateAffectedCells(cube, 'square').length).toBe(9);
  });

  it('calibrates background map image scale and offset to align printed squares with grid lines', () => {
    // Suppose current image is 30 cells wide at offset (0, 0), gridSize = 32px.
    // Printed squares are currently 48px wide (1.5x too large), so a 3x3 box spans 144px x 144px starting at (48, 48).
    const calibrated = computeCalibratedBackground({
      boxLeftPx: 48,
      boxTopPx: 48,
      boxWidthPx: 144,
      boxHeightPx: 144,
      cellsX: 3,
      cellsY: 3,
      currentWidthCells: 30,
      currentOffsetX: 0,
      currentOffsetY: 0,
      gridSize: 32,
    });

    expect(calibrated).not.toBeNull();
    // Image needs to shrink by 32/48 = 2/3 -> 20 cells wide.
    expect(calibrated!.gridMapBackgroundWidthCells).toBeCloseTo(20, 1);
    // Box corner originally at 48px from image origin becomes 32px (1 cell) after scaling;
    // snapped to nearest intersection (round(48/32) = 2), so image offset becomes +1 cell.
    expect(calibrated!.gridMapBackgroundOffsetX).toBeCloseTo(1, 1);
    expect(calibrated!.gridMapBackgroundOffsetY).toBeCloseTo(1, 1);
  });

  it('matches active Initiative Tracker participants to Grid Map tokens', () => {
    const character = {
      id: 'c1',
      name: 'Table',
      activeSheetId: 's1',
      sheets: [{
        id: 's1',
        name: 'Combat',
        widgets: [{
          id: 'init-1',
          type: 'INITIATIVE_TRACKER',
          x: 0,
          y: 0,
          data: {
            initiativeCurrentIndex: 1,
            initiativeEncounter: [
              { id: 'e1', name: 'Goblin', diceFaces: 20, flatBonus: 2 },
              { id: 'e2', name: 'Aria', diceFaces: 20, flatBonus: 4 },
            ],
          },
        }],
      }],
    } as unknown as Character;

    const summary = collectInitiativeSummary(character);
    expect(summary.allNames).toEqual(['Aria', 'Goblin']);
    expect(isTokenActiveTurn({ id: 't1', name: 'aria', color: '#000', column: 0, row: 0 }, summary.activeNames)).toBe(true);
    expect(isTokenActiveTurn({ id: 't2', name: 'Goblin', color: '#000', column: 0, row: 0 }, summary.activeNames)).toBe(false);
    expect(isTokenActiveTurn({ id: 't3', name: 'Hero', linkedInitiativeName: 'Aria', color: '#000', column: 0, row: 0 }, summary.activeNames)).toBe(true);
  });

  it('computes wall-aware dynamic vision per player without leaking through walls or corners', () => {
    // Wall dividing column 2 and column 3 from row 0..6, plus a sealed horizontal wall at row 3 from col 3..6.
    const walls = [
      { id: 'w1', start: { column: 3, row: 0 }, end: { column: 3, row: 6 } },
      { id: 'w2', start: { column: 3, row: 3 }, end: { column: 6, row: 3 } },
    ];
    const aria: GridMapToken = { id: 't-aria', name: 'Aria', color: '#2563eb', column: 2, row: 2, linkedParticipantId: 'p1', visionRadius: 5 };
    const bob: GridMapToken = { id: 't-bob', name: 'Bob', color: '#16a34a', column: 4, row: 2, linkedParticipantId: 'p2', visionRadius: 5 };
    const goblin: GridMapToken = { id: 't-goblin', name: 'Goblin', color: '#dc2626', column: 4, row: 4 };

    const ariaVision = computeViewerVision([aria, bob, goblin], walls, 'p1', 'square', 6);
    // Aria sees her side of the wall, NOT Bob's room or Goblin's room.
    expect(ariaVision.visibleCells.has(fogCellKey(2, 2))).toBe(true);
    expect(ariaVision.visibleCells.has(fogCellKey(1, 2))).toBe(true);
    expect(ariaVision.visibleCells.has(fogCellKey(3, 2))).toBe(false);
    expect(ariaVision.visibleCells.has(fogCellKey(4, 2))).toBe(false);
    expect(ariaVision.visibleCells.has(fogCellKey(4, 4))).toBe(false);

    // Bob sees his own room (row 2, col 3..5), NOT Aria's side (col 2) and NOT Goblin's side below wall w2 (row 4).
    const bobVision = computeViewerVision([aria, bob, goblin], walls, 'p2', 'square', 6);
    expect(bobVision.visibleCells.has(fogCellKey(4, 2))).toBe(true);
    expect(bobVision.visibleCells.has(fogCellKey(3, 2))).toBe(true);
    expect(bobVision.visibleCells.has(fogCellKey(2, 2))).toBe(false);
    expect(bobVision.visibleCells.has(fogCellKey(4, 4))).toBe(false);

    // Removing the vertical wall (opening the room) lets Aria see Bob immediately!
    const openVision = computeTokenVisibleCells(aria, [walls[1]], 'square', 6);
    expect(openVision.has(fogCellKey(4, 2))).toBe(true);
    expect(openVision.has(fogCellKey(4, 4))).toBe(false);

    // Explored memory shows dim shroud ('explored'), and hides enemy tokens outside active LoS.
    const explored = mergePlayerExploredCells(undefined, 'p1', new Set([fogCellKey(4, 4)]));
    const fogOpts = {
      fogEnabled: true,
      defaultHidden: true,
      manualCells: new Set<string>(),
      dynamicVision: true,
      explorationEnabled: true,
      activeVisibleCells: ariaVision.visibleCells,
      exploredCells: new Set(explored!['p1']),
    };
    expect(getCellVisibilityState(2, 2, fogOpts)).toBe('visible');
    expect(getCellVisibilityState(4, 4, fogOpts)).toBe('explored');
    expect(getCellVisibilityState(5, 5, fogOpts)).toBe('hidden');
    expect(isTokenVisibleToViewer(goblin, ariaVision.observerTokenIds, fogOpts, 'square')).toBe(false);
    expect(isTokenVisibleToViewer(aria, ariaVision.observerTokenIds, fogOpts, 'square')).toBe(true);
  });

  it('builds rectangle and circle wall shapes and lets open doors pass line of sight while closed doors block it', () => {
    let seq = 0;
    const makeId = () => `w-${++seq}`;
    const rect = buildRectangleWalls({ column: 1, row: 1 }, { column: 4, row: 3 }, makeId);
    expect(rect).toHaveLength(4);

    const circle = buildCircleWalls({ column: 5, row: 5 }, { column: 7, row: 5 }, makeId);
    expect(circle.length).toBeGreaterThanOrEqual(12);

    const observer: GridMapToken = { id: 't1', name: 'Hero', color: '#2563eb', column: 1, row: 2, visionRadius: 6 };
    const closedDoor = { id: 'd1', start: { column: 3, row: 0 }, end: { column: 3, row: 5 }, kind: 'door' as const, isOpen: false };
    const openDoor = { ...closedDoor, isOpen: true };

    expect(computeTokenVisibleCells(observer, [closedDoor], 'square', 6).has(fogCellKey(4, 2))).toBe(false);
    expect(computeTokenVisibleCells(observer, [openDoor], 'square', 6).has(fogCellKey(4, 2))).toBe(true);
  });

  it('splits or trims overlapping walls when a door is drawn over them and preserves perpendicular walls', () => {
    let seq = 0;
    const makeId = () => `id-${++seq}`;
    const room = buildRectangleWalls({ column: 2, row: 1 }, { column: 6, row: 5 }, makeId);

    // Draw a 1-cell door in the middle of the right wall (col 6, row 2 -> 3).
    const withMiddleDoor = insertDoorIntoWalls(room, { column: 6, row: 2 }, { column: 6, row: 3 }, makeId);
    // 3 untouched room walls + 2 split segments of the right wall + 1 door = 6 segments total.
    expect(withMiddleDoor).toHaveLength(6);
    const door = withMiddleDoor.find((w) => w.kind === 'door')!;
    expect(door).toMatchObject({ start: { column: 6, row: 2 }, end: { column: 6, row: 3 }, isOpen: false });
    const rightWalls = withMiddleDoor.filter((w) => w.kind !== 'door' && w.start.column === 6 && w.end.column === 6);
    expect(rightWalls).toHaveLength(2);
    expect(rightWalls.map((w) => [w.start.row, w.end.row])).toEqual([[1, 2], [3, 5]]);

    // Opening that door now lets an observer inside the room see past col 6!
    const observer: GridMapToken = { id: 't1', name: 'Hero', color: '#2563eb', column: 5, row: 2, visionRadius: 5 };
    expect(computeTokenVisibleCells(observer, withMiddleDoor, 'square', 5).has(fogCellKey(7, 2))).toBe(false);
    const opened = withMiddleDoor.map((w) => (w.id === door.id ? { ...w, isOpen: true } : w));
    expect(computeTokenVisibleCells(observer, opened, 'square', 5).has(fogCellKey(7, 2))).toBe(true);

    // Door drawn from the start of a wall trims it to 1 remaining piece.
    const trimmed = insertDoorIntoWalls(
      [{ id: 'top', start: { column: 0, row: 0 }, end: { column: 4, row: 0 }, kind: 'wall' }],
      { column: 0, row: 0 },
      { column: 1, row: 0 },
      makeId,
    );
    expect(trimmed).toHaveLength(2);
    expect(trimmed[0]).toMatchObject({ start: { column: 1, row: 0 }, end: { column: 4, row: 0 }, kind: 'wall' });
    expect(trimmed[1]).toMatchObject({ start: { column: 0, row: 0 }, end: { column: 1, row: 0 }, kind: 'door' });

    // Door covering an entire wall removes the wall completely.
    const replaced = insertDoorIntoWalls(
      [{ id: 'short', start: { column: 2, row: 2 }, end: { column: 3, row: 2 }, kind: 'wall' }],
      { column: 1, row: 2 },
      { column: 4, row: 2 },
      makeId,
    );
    expect(replaced).toHaveLength(1);
    expect(replaced[0].kind).toBe('door');
  });

  it('carves a door into a circular wall polygon with margin so opening it reveals line of sight while closed keeps it sealed', () => {
    let seq = 0;
    const makeId = () => `c-${++seq}`;
    const circle = buildCircleWalls({ column: 8, row: 8 }, { column: 11, row: 8 }, makeId);

    // Draw a vertical door snapped to grid intersections along the left edge of the circle (col 5, row 7 -> 9).
    const withDoor = insertDoorIntoWalls(circle, { column: 5, row: 7 }, { column: 5, row: 9 }, makeId);
    const door = withDoor.find((w) => w.kind === 'door')!;
    expect(door).toBeDefined();
    // Circle chords along the doorway were removed/trimmed so total non-door walls decreased.
    expect(withDoor.filter((w) => w.kind !== 'door').length).toBeLessThan(circle.length);

    // Observer just outside the left edge of the circle looking into the center (8, 8).
    const observer: GridMapToken = { id: 't1', name: 'Hero', color: '#2563eb', column: 3, row: 7, visionRadius: 6 };
    // Closed door still seals the circle (no vision leak into center).
    expect(computeTokenVisibleCells(observer, withDoor, 'square', 6).has(fogCellKey(7, 7))).toBe(false);

    // Opening the door now gives clear line of sight straight into the circular room!
    const opened = withDoor.map((w) => (w.id === door.id ? { ...w, isOpen: true } : w));
    expect(computeTokenVisibleCells(observer, opened, 'square', 6).has(fogCellKey(7, 7))).toBe(true);
  });

  it('supports free (gridless) mode for AoE labels and fractional token vision', () => {
    const circle = { shape: 'circle' as const, origin: { column: 1.25, row: 2.5 }, target: { column: 4.25, row: 2.5 } };
    expect(getTemplateAffectedCells(circle, 'free')).toEqual([]);
    expect(getTemplateDistanceLabel(circle, 5, 'ft', 'free')).toBe('15 ft radius');

    const observer: GridMapToken = { id: 'f1', name: 'Scout', color: '#2563eb', column: 1.35, row: 2.4, visionRadius: 4 };
    const wall: GridMapWall = { id: 'w1', start: { column: 3.1, row: 0.5 }, end: { column: 3.1, row: 5.5 }, kind: 'wall' };
    const visible = computeTokenVisibleCells(observer, [wall], 'free', 4);
    expect(visible.has(fogCellKey(2, 2))).toBe(true);
    expect(visible.has(fogCellKey(4, 2))).toBe(false);
  });
});
