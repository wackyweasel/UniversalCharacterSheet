import { KeyboardEvent, PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CloudFog, Crosshair, DoorClosed, DoorOpen, Eye, EyeOff, Lock, Pin, Swords, Unlock } from 'lucide-react';
import { InlineFormulaText } from '../InlineFormulaText';
import { v4 as uuidv4 } from 'uuid';
import { GridMapPoint, GridMapTemplate, GridMapTemplateShape, GridMapToken, GridMapTokenSize, GridMapWall, Widget } from '../../types';
import { useTouchCameraPinchCancellation } from '../../hooks/useTouchCamera';
import { useStore } from '../../store/useStore';
import { useSessionStore } from '../../store/useSessionStore';
import { resolveLiveGridMapToken } from '../../collab/partyStats';
import { EraserIcon, HandIcon, MinusIcon, PencilIcon, PlusIcon, PointerIcon, ResetIcon, RulerIcon, TrashIcon, UndoIcon, WallIcon } from '../icons';
import { Tooltip } from '../Tooltip';
import { SQUARE_TOKEN_CELLS, readableTextColor } from '../../utils/gridMapTokens';
import {
  AOE_COLORS,
  AOE_SHAPE_LABELS,
  DEFAULT_VISION_RADIUS,
  applyFogCells,
  buildCircleWalls,
  buildRectangleWalls,
  collectFogBrushCells,
  collectFogRectCells,
  collectInitiativeSummary,
  computeCalibratedBackground,
  computeTokenVisibleCells,
  computeViewerVision,
  getCellVisibilityState,
  getTemplateAffectedCells,
  getTemplateDistanceLabel,
  getTokenVisionOwnerKey,
  hitTestTemplate,
  insertDoorIntoWalls,
  isTokenActiveTurn,
  isTokenVisibleToViewer,
  mergePlayerExploredCells,
  type FogVisibilityOptions,
} from '../../utils/gridMapTactics';
import { CaptionLayout, drawTokenBars, drawTokenBody, drawTokenCaption, layoutTokenCaption } from '../../utils/gridMapTokenRendering';
import { GridMapTokenDialog, GridMapTokenDraft } from './GridMapTokenDialog';

interface Props {
  widget: Widget;
  mode: 'play' | 'print';
  width: number;
  height: number;
  interactive?: boolean;
  sheetScale?: number;
}

type Tool = 'select' | 'pan' | 'measure' | 'wall' | 'erase' | 'fog' | 'calibrate';
type MeasureMode = 'ruler' | GridMapTemplateShape;
type WallMode = 'line' | 'rectangle' | 'circle' | 'door';
type FogBrushShape = 'box' | 'brush';
type TokenDialogState = { mode: 'add' } | { mode: 'edit'; tokenId: string } | null;

interface CanvasSize {
  width: number;
  height: number;
}

interface SceneSnapshot {
  tokens: GridMapToken[];
  walls: GridMapWall[];
  templates: GridMapTemplate[];
  fogCells: string[];
}

interface FogDrag {
  pointerId: number;
  start: GridMapPoint;
  current: GridMapPoint;
}

interface CalibrationBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface CalibrationDrag {
  pointerId: number;
  mode: 'move' | 'resize';
  originPointer: PixelPoint;
  originBox: CalibrationBox;
}

interface TokenDrag {
  pointerId: number;
  tokenId: string;
  origin: GridMapPoint;
  current: GridMapPoint;
  pointerOffset: { x: number; y: number };
  previewCenter: { x: number; y: number };
}

interface WallDraft {
  pointerId: number;
  start: GridMapPoint;
  end: GridMapPoint;
}

interface Measurement {
  pointerId: number | null;
  start: GridMapPoint;
  end: GridMapPoint;
}

interface PanDrag {
  pointerId: number;
  pointerOrigin: { x: number; y: number };
  panOrigin: { x: number; y: number };
}

interface PixelPoint {
  x: number;
  y: number;
}

const MAX_UNDO_STEPS = 30;
const MIN_MAP_ZOOM = 0.2;
const MAX_MAP_ZOOM = 3;

function pointsEqual(first: GridMapPoint, second: GridMapPoint) {
  return first.column === second.column && first.row === second.row;
}

function pointToSegmentDistance(point: { x: number; y: number }, start: { x: number; y: number }, end: { x: number; y: number }) {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  const lengthSquared = deltaX * deltaX + deltaY * deltaY;
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y);

  const amount = Math.max(0, Math.min(1, ((point.x - start.x) * deltaX + (point.y - start.y) * deltaY) / lengthSquared));
  return Math.hypot(point.x - (start.x + amount * deltaX), point.y - (start.y + amount * deltaY));
}

function cloneScene(
  tokens: GridMapToken[],
  walls: GridMapWall[],
  templates: GridMapTemplate[],
  fogCells: string[],
): SceneSnapshot {
  return {
    tokens: tokens.map((token) => ({ ...token })),
    walls: walls.map((wall) => ({ ...wall, start: { ...wall.start }, end: { ...wall.end } })),
    templates: templates.map((template) => ({
      ...template,
      origin: { ...template.origin },
      target: { ...template.target },
    })),
    fogCells: [...fogCells],
  };
}

function roundAxial(q: number, r: number) {
  let roundedQ = Math.round(q);
  let roundedR = Math.round(r);
  const roundedS = Math.round(-q - r);
  const qDifference = Math.abs(roundedQ - q);
  const rDifference = Math.abs(roundedR - r);
  const sDifference = Math.abs(roundedS + q + r);

  if (qDifference > rDifference && qDifference > sDifference) {
    roundedQ = -roundedR - roundedS;
  } else if (rDifference > sDifference) {
    roundedR = -roundedQ - roundedS;
  }

  return { q: roundedQ, r: roundedR };
}

function tracePointyHex(context: CanvasRenderingContext2D, center: PixelPoint, radius: number) {
  context.beginPath();
  for (let index = 0; index < 6; index += 1) {
    const angle = -Math.PI / 2 + index * Math.PI / 3;
    const x = center.x + Math.cos(angle) * radius;
    const y = center.y + Math.sin(angle) * radius;
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.closePath();
}

function getInnerTokenFontSize(context: CanvasRenderingContext2D, name: string, preferredSize: number, maxWidth: number) {
  for (let size = preferredSize; size >= 6.5; size -= 0.5) {
    context.font = `600 ${size}px sans-serif`;
    if (context.measureText(name).width <= maxWidth) return size;
  }
  return null;
}

function getTokenDiameterInCells(size: GridMapTokenSize = 'medium', gridType: 'square' | 'hex') {
  if (size === 'tiny') return 0.5;
  if (gridType === 'square') return Math.sqrt(SQUARE_TOKEN_CELLS[size]);
  if (size === 'large') return 2;
  if (size === 'huge') return 3;
  if (size === 'gargantuan') return 5;
  return 1;
}

function getTokenRadius(size: GridMapTokenSize | undefined, gridType: 'square' | 'hex', gridSize: number) {
  const diameter = getTokenDiameterInCells(size, gridType);
  return Math.max(gridSize * 0.24, (diameter * 0.5 - 0.1) * gridSize);
}

export default function GridMapWidget({ widget, mode, interactive = true, sheetScale = 1 }: Props) {
  const updateWidgetData = useStore((state) => state.updateWidgetData);
  const activeCharacter = useStore((state) => state.characters.find((c) => c.id === state.activeCharacterId));
  const sessionRole = useSessionStore((state) => state.role);
  const sessionSelfRole = useSessionStore((state) => state.selfRole);
  const sessionSelfId = useSessionStore((state) => state.selfId);
  const sessionCharacterId = useSessionStore((state) => state.characterId);
  const sessionParticipants = useSessionStore((state) => state.participants);
  const partyMembers = useSessionStore((state) => state.partyMembers);
  const pendingTokenPlacement = useSessionStore((state) => state.pendingTokenPlacement);
  const setPendingTokenPlacement = useSessionStore((state) => state.setPendingTokenPlacement);

  const {
    label,
    gridMapGridType = 'square',
    gridMapGridSize = 32,
    gridMapGridColor = '#cbd5e1',
    gridMapWallColor = '#64748b',
    gridMapWallWidth = 4,
    gridMapDefaultTokenColor = '#2563eb',
    gridMapCellDistance = 5,
    gridMapDistanceUnit = 'ft',
    gridMapShowGrid = true,
    gridMapGridOpacity = 1,
    gridMapGridLineWidth = 1,
    gridMapGridStyle = 'solid',
    gridMapMajorLineEvery = 5,
    gridMapBackgroundColor,
    gridMapBackgroundImage,
    gridMapBackgroundWidthCells = 30,
    gridMapBackgroundOffsetX = 0,
    gridMapBackgroundOffsetY = 0,
    gridMapBackgroundOpacity = 1,
    gridMapFogEnabled = false,
    gridMapFogDefaultHidden = true,
    gridMapDynamicVision = true,
    gridMapFogExploration = true,
    gridMapDefaultVisionRadius = DEFAULT_VISION_RADIUS,
    gridMapPlayerExplored,
    gridMapLockedForPlayers = true,
  } = widget.data;

  const isOnSharedBoard = Boolean(activeCharacter && sessionCharacterId === activeCharacter.id);
  const isGuestOnSharedBoard = sessionRole === 'guest' && isOnSharedBoard;
  const isGuestSpectator = isGuestOnSharedBoard && sessionSelfRole === 'spectator';
  const isGmOrSolo = !isGuestOnSharedBoard;
  const canEditGmLayers = !isGuestSpectator && (isGmOrSolo || !gridMapLockedForPlayers);

  const [tokens, setTokens] = useState<GridMapToken[]>(widget.data.gridMapTokens || []);
  const [walls, setWalls] = useState<GridMapWall[]>(widget.data.gridMapWalls || []);
  const [templates, setTemplates] = useState<GridMapTemplate[]>(widget.data.gridMapTemplates || []);
  const [fogCells, setFogCells] = useState<string[]>(widget.data.gridMapFogCells || []);
  const [playerExplored, setPlayerExplored] = useState<Record<string, string[]>>(gridMapPlayerExplored || {});
  const [tool, setTool] = useState<Tool>('select');
  const [measureMode, setMeasureMode] = useState<MeasureMode>('ruler');
  const [wallMode, setWallMode] = useState<WallMode>('line');
  const [aoeColor, setAoeColor] = useState<string>(AOE_COLORS[0]);
  const [fogAction, setFogAction] = useState<'reveal' | 'hide'>('reveal');
  const [fogShape, setFogShape] = useState<FogBrushShape>('box');
  const [fogBrushRadius, setFogBrushRadius] = useState<number>(1);
  /** GM/solo view perspective: 'gm' (overview), 'none' (raw player fog), '<participantId>', or 'token:<tokenId>'. */
  const [gmInspectView, setGmInspectView] = useState<string>('gm');
  const [fogDrag, setFogDrag] = useState<FogDrag | null>(null);
  const [calibrationCells, setCalibrationCells] = useState<number>(3);
  const [calibrationBox, setCalibrationBox] = useState<CalibrationBox>({ left: 64, top: 64, width: 96, height: 96 });
  const [calibrationDrag, setCalibrationDrag] = useState<CalibrationDrag | null>(null);
  const [selectedTokenId, setSelectedTokenId] = useState<string | null>(null);
  const [hoveredTokenId, setHoveredTokenId] = useState<string | null>(null);
  const [hoveredDoorId, setHoveredDoorId] = useState<string | null>(null);
  const [confirmOpenDoorId, setConfirmOpenDoorId] = useState<string | null>(null);
  const [placementHoverCell, setPlacementHoverCell] = useState<GridMapPoint | null>(null);
  const [tokenDrag, setTokenDrag] = useState<TokenDrag | null>(null);
  const [wallDraft, setWallDraft] = useState<WallDraft | null>(null);
  const [measurement, setMeasurement] = useState<Measurement | null>(null);
  const [panDrag, setPanDrag] = useState<PanDrag | null>(null);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [mapZoom, setMapZoom] = useState(1);
  const [viewLocked, setViewLocked] = useState(false);
  const [undoHistory, setUndoHistory] = useState<SceneSnapshot[]>([]);
  const [tokenDialog, setTokenDialog] = useState<TokenDialogState>(null);
  const [imageVersion, setImageVersion] = useState(0);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [canvasSize, setCanvasSize] = useState<CanvasSize>({ width: 1, height: 1 });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canvasShellRef = useRef<HTMLDivElement>(null);
  const activePointerRef = useRef<number | null>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());

  const fogCellSet = useMemo(() => new Set(fogCells), [fogCells]);
  const viewAsPlayer = isGuestOnSharedBoard || gmInspectView !== 'gm';

  // Selectable player & token perspectives for the GM View-As inspector.
  const inspectViewOptions = useMemo(() => {
    const items: Array<{ value: string; label: string; group: 'Players' | 'Tokens' }> = [];
    const seenParticipantIds = new Set<string>();
    for (const participant of sessionParticipants) {
      if (participant.isHost) continue;
      seenParticipantIds.add(participant.id);
      const member = partyMembers.find((m) => m.participantId === participant.id);
      const labelText = member
        ? (member.characterName.trim().toLowerCase() === participant.name.trim().toLowerCase()
          ? member.characterName
          : `${member.characterName} (${participant.name})`)
        : participant.name;
      items.push({ value: participant.id, label: labelText, group: 'Players' });
    }
    for (const token of tokens) {
      if (token.linkedParticipantId && !seenParticipantIds.has(token.linkedParticipantId)) {
        seenParticipantIds.add(token.linkedParticipantId);
        items.push({ value: token.linkedParticipantId, label: `${token.name} (linked player)`, group: 'Players' });
      }
      if (!token.linkedParticipantId) {
        items.push({ value: `token:${token.id}`, label: `Token: ${token.name}`, group: 'Tokens' });
      }
    }
    return items;
  }, [partyMembers, sessionParticipants, tokens]);

  // Reset GM inspect view if the inspected token/player was removed.
  useEffect(() => {
    if (gmInspectView === 'gm' || gmInspectView === 'none') return;
    if (!inspectViewOptions.some((opt) => opt.value === gmInspectView)) {
      setGmInspectView('gm');
    }
  }, [gmInspectView, inspectViewOptions]);

  // Active viewer key for dynamic Line-of-Sight calculation.
  const activeViewerKey: string | null = useMemo(() => {
    if (isGuestOnSharedBoard) return sessionSelfId;
    if (gmInspectView === 'gm') return '__all__';
    if (gmInspectView === 'none') return null;
    return gmInspectView;
  }, [gmInspectView, isGuestOnSharedBoard, sessionSelfId]);

  const allCharacterWidgets = useMemo(
    () => (activeCharacter ? activeCharacter.sheets.flatMap((sheet) => sheet.widgets) : []),
    [activeCharacter],
  );
  const initiativeTrackerWidget = useMemo(() => {
    const activeSheet = activeCharacter?.sheets.find((sheet) => sheet.id === activeCharacter.activeSheetId);
    return activeSheet?.widgets.find((w) => w.type === 'INITIATIVE_TRACKER')
      ?? allCharacterWidgets.find((w) => w.type === 'INITIATIVE_TRACKER')
      ?? null;
  }, [activeCharacter, allCharacterWidgets]);

  const getTokenInitiativeBonus = useCallback((token: Pick<GridMapToken, 'linkedParticipantId' | 'attributes'>): number => {
    if (token.linkedParticipantId) {
      const member = partyMembers.find((m) => m.participantId === token.linkedParticipantId);
      if (member?.initiativeBonus !== undefined) return member.initiativeBonus;
    }
    const initAttr = (token.attributes || []).find((attr) => {
      const normalized = attr.name.trim().toLowerCase();
      return normalized === 'init' || normalized === 'initiative' || normalized === 'ini' || normalized === 'reflex';
    });
    if (initAttr && initAttr.value !== undefined) {
      const parsed = Number(String(initAttr.value).trim().replace(/^\+/, ''));
      if (Number.isFinite(parsed)) return Math.round(parsed);
    }
    return 0;
  }, [partyMembers]);

  const addTokenToInitiative = useCallback((token: Pick<GridMapToken, 'name' | 'linkedParticipantId' | 'linkedInitiativeName' | 'attributes'>) => {
    if (!initiativeTrackerWidget || isGuestSpectator) return false;
    const entryName = (token.linkedInitiativeName || token.name).trim();
    if (!entryName) return false;
    const encounter = initiativeTrackerWidget.data.initiativeEncounter || [];
    const flatBonus = getTokenInitiativeBonus(token);
    const existingIndex = encounter.findIndex((entry) => entry.name.trim().toLowerCase() === entryName.toLowerCase());
    if (existingIndex !== -1) {
      if (encounter[existingIndex].flatBonus !== flatBonus) {
        updateWidgetData(initiativeTrackerWidget.id, {
          initiativeEncounter: encounter.map((entry, idx) => (idx === existingIndex ? { ...entry, flatBonus } : entry)),
        });
      }
      return true;
    }
    updateWidgetData(initiativeTrackerWidget.id, {
      initiativeEncounter: [
        ...encounter,
        {
          id: uuidv4(),
          name: entryName,
          diceFaces: 20,
          diceExpression: '1d20',
          flatBonus,
          isTemporary: true,
        },
      ],
    });
    return true;
  }, [getTokenInitiativeBonus, initiativeTrackerWidget, isGuestSpectator, updateWidgetData]);

  const initiativeSummary = useMemo(() => collectInitiativeSummary(activeCharacter), [activeCharacter]);
  const healthBars = useMemo(
    () => allCharacterWidgets
      .filter((w) => w.type === 'HEALTH_BAR')
      .map((w) => ({ id: w.id, label: w.data.label?.trim() || 'Health Bar' })),
    [allCharacterWidgets],
  );
  const resolvedTokens = useMemo(
    () => tokens.map((token) => resolveLiveGridMapToken(token, partyMembers, allCharacterWidgets)),
    [allCharacterWidgets, partyMembers, tokens],
  );

  // Substitute dragged token's live snapped cell so fog dynamically parts in real time while dragging!
  const liveVisionTokens = useMemo(() => {
    if (!tokenDrag) return resolvedTokens;
    return resolvedTokens.map((token) => (
      token.id === tokenDrag.tokenId
        ? { ...token, column: tokenDrag.current.column, row: tokenDrag.current.row }
        : token
    ));
  }, [resolvedTokens, tokenDrag]);

  const viewerVision = useMemo(() => {
    if (!gridMapFogEnabled || !gridMapDynamicVision) {
      return { visibleCells: new Set<string>(), observerTokenIds: new Set<string>() };
    }
    return computeViewerVision(
      liveVisionTokens,
      walls,
      activeViewerKey,
      gridMapGridType,
      gridMapDefaultVisionRadius,
    );
  }, [activeViewerKey, gridMapDefaultVisionRadius, gridMapDynamicVision, gridMapFogEnabled, gridMapGridType, liveVisionTokens, walls]);

  const activeExploredSet = useMemo(() => {
    if (!gridMapFogEnabled || !gridMapDynamicVision || !gridMapFogExploration || !activeViewerKey) {
      return new Set<string>();
    }
    if (activeViewerKey === '__all__') {
      const union = new Set<string>();
      for (const [ownerKey, list] of Object.entries(playerExplored)) {
        if (ownerKey.startsWith('token:')) continue;
        for (const key of list) union.add(key);
      }
      return union;
    }
    return new Set(playerExplored[activeViewerKey] ?? []);
  }, [activeViewerKey, gridMapDynamicVision, gridMapFogEnabled, gridMapFogExploration, playerExplored]);

  const fogVisibilityOptions = useMemo<FogVisibilityOptions>(() => ({
    fogEnabled: gridMapFogEnabled,
    defaultHidden: gridMapFogDefaultHidden,
    manualCells: fogCellSet,
    dynamicVision: gridMapDynamicVision,
    explorationEnabled: gridMapFogExploration,
    activeVisibleCells: viewerVision.visibleCells,
    exploredCells: activeExploredSet,
  }), [activeExploredSet, fogCellSet, gridMapDynamicVision, gridMapFogDefaultHidden, gridMapFogEnabled, gridMapFogExploration, viewerVision.visibleCells]);

  const visibleTokens = useMemo(() => {
    if (!viewAsPlayer) return resolvedTokens;
    return resolvedTokens
      .filter((token) => isTokenVisibleToViewer(token, viewerVision.observerTokenIds, fogVisibilityOptions, gridMapGridType))
      .map((token) => (
        token.attributes?.some((attr) => attr.visibleToPlayers === false)
          ? { ...token, attributes: token.attributes.filter((attr) => attr.visibleToPlayers !== false) }
          : token
      ));
  }, [fogVisibilityOptions, gridMapGridType, resolvedTokens, viewAsPlayer, viewerVision.observerTokenIds]);

  const getTokenImage = useCallback((source: string | undefined) => {
    // Only embedded images: a URL set by another participant or an imported file would leak the viewer's IP when loaded.
    if (!source || !source.startsWith('data:image/')) return null;
    const cache = imageCacheRef.current;
    let image = cache.get(source);
    if (!image) {
      image = new Image();
      image.onload = () => setImageVersion((version) => version + 1);
      image.src = source;
      cache.set(source, image);
    }
    return image.complete && image.naturalWidth > 0 ? image : null;
  }, []);

  const canInteract = interactive && mode !== 'print';
  const measurementDistanceLabel = measurement ? (() => {
    if (measureMode !== 'ruler') {
      return getTemplateDistanceLabel(
        { shape: measureMode, origin: measurement.start, target: measurement.end, lineWidthCells: 1 },
        gridMapCellDistance,
        gridMapDistanceUnit,
        gridMapGridType,
      );
    }
    const cellDeltaX = measurement.end.column - measurement.start.column;
    const cellDeltaY = measurement.end.row - measurement.start.row;
    const distance = Math.hypot(cellDeltaX, cellDeltaY) * Math.max(0.1, gridMapCellDistance);
    return `${Math.round(distance * 10) / 10} ${gridMapDistanceUnit.trim() || 'ft'}`;
  })() : null;

  useEffect(() => {
    setTokens(widget.data.gridMapTokens || []);
  }, [widget.data.gridMapTokens]);

  useEffect(() => {
    setWalls(widget.data.gridMapWalls || []);
  }, [widget.data.gridMapWalls]);

  useEffect(() => {
    setTemplates(widget.data.gridMapTemplates || []);
  }, [widget.data.gridMapTemplates]);

  useEffect(() => {
    setFogCells(widget.data.gridMapFogCells || []);
  }, [widget.data.gridMapFogCells]);

  useEffect(() => {
    setPlayerExplored(widget.data.gridMapPlayerExplored || {});
  }, [widget.data.gridMapPlayerExplored]);

  useEffect(() => {
    if (!canEditGmLayers && (tool === 'fog' || tool === 'wall' || tool === 'calibrate')) {
      setTool('select');
    }
  }, [canEditGmLayers, tool]);

  useEffect(() => {
    if (selectedTokenId && !tokens.some((token) => token.id === selectedTokenId)) {
      setSelectedTokenId(null);
    }
  }, [selectedTokenId, tokens]);

  useEffect(() => {
    if (tool !== 'measure') setMeasurement(null);
    if (tool !== 'fog') setFogDrag(null);
    if (tool !== 'calibrate') setCalibrationDrag(null);
  }, [tool]);

  useEffect(() => {
    if (!pendingTokenPlacement) {
      setPlacementHoverCell(null);
      return;
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setPendingTokenPlacement(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingTokenPlacement, setPendingTokenPlacement]);

  useEffect(() => {
    if (tool === 'calibrate') {
      const size = gridMapGridSize * calibrationCells;
      const center = {
        x: (canvasSize.width / 2 - panOffset.x) / mapZoom,
        y: (canvasSize.height / 2 - panOffset.y) / mapZoom,
      };
      setCalibrationBox({
        left: Math.max(0, Math.round((center.x - size / 2) / gridMapGridSize) * gridMapGridSize),
        top: Math.max(0, Math.round((center.y - size / 2) / gridMapGridSize) * gridMapGridSize),
        width: size,
        height: size,
      });
    }
  }, [calibrationCells, tool]);

  useEffect(() => {
    setTokenDrag(null);
    setWallDraft(null);
    setMeasurement(null);
    setHoveredTokenId(null);
  }, [gridMapGridType]);

  useEffect(() => {
    const shell = canvasShellRef.current;
    if (!shell) return;

    const updateSize = () => {
      setCanvasSize({
        width: Math.max(1, shell.clientWidth),
        height: Math.max(1, shell.clientHeight),
      });
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  const releaseActivePointer = useCallback(() => {
    const canvas = canvasRef.current;
    const pointerId = activePointerRef.current;
    if (canvas && pointerId !== null && canvas.hasPointerCapture(pointerId)) {
      canvas.releasePointerCapture(pointerId);
    }
    activePointerRef.current = null;
  }, []);

  useTouchCameraPinchCancellation(() => {
    if (panDrag) setPanOffset(panDrag.panOrigin);
    releaseActivePointer();
    setTokenDrag(null);
    setWallDraft(null);
    if (measurement?.pointerId !== null) setMeasurement(null);
    setPanDrag(null);
    setHoveredTokenId(null);
  });

  const pushUndo = useCallback((
    currentTokens: GridMapToken[],
    currentWalls: GridMapWall[],
    currentTemplates: GridMapTemplate[],
    currentFogCells: string[],
  ) => {
    const snapshot = cloneScene(currentTokens, currentWalls, currentTemplates, currentFogCells);
    setUndoHistory((history) => [...history.slice(-(MAX_UNDO_STEPS - 1)), snapshot]);
  }, []);

  const seedExploredForTokens = useCallback((
    targetTokens: GridMapToken[],
    targetWalls: GridMapWall[],
    baseExplored: Record<string, string[]>,
  ): Record<string, string[]> => {
    let next: Record<string, string[]> | undefined = baseExplored;
    for (const token of targetTokens) {
      if (token.hidden) continue;
      const visible = computeTokenVisibleCells(token, targetWalls, gridMapGridType, gridMapDefaultVisionRadius);
      next = mergePlayerExploredCells(next, getTokenVisionOwnerKey(token), visible);
    }
    return next ?? baseExplored;
  }, [gridMapDefaultVisionRadius, gridMapGridType]);

  const commitScene = useCallback((
    nextTokens: GridMapToken[],
    nextWalls: GridMapWall[],
    remember = true,
    nextTemplates: GridMapTemplate[] = templates,
    nextFogCells: string[] = fogCells,
    overrideExplored?: Record<string, string[]>,
  ) => {
    if (isGuestSpectator) return;
    if (remember) pushUndo(tokens, walls, templates, fogCells);
    let nextExplored = overrideExplored ?? playerExplored;
    if (!overrideExplored && gridMapFogEnabled && gridMapDynamicVision && gridMapFogExploration) {
      nextExplored = seedExploredForTokens(nextTokens, nextWalls, nextExplored);
    }
    setTokens(nextTokens);
    setWalls(nextWalls);
    setTemplates(nextTemplates);
    setFogCells(nextFogCells);
    setPlayerExplored(nextExplored);
    updateWidgetData(widget.id, {
      gridMapTokens: nextTokens,
      gridMapWalls: nextWalls,
      gridMapTemplates: nextTemplates,
      gridMapFogCells: nextFogCells,
      gridMapPlayerExplored: nextExplored,
    });
  }, [fogCells, gridMapDynamicVision, gridMapFogEnabled, gridMapFogExploration, isGuestSpectator, playerExplored, pushUndo, seedExploredForTokens, templates, tokens, updateWidgetData, walls, widget.id]);

  const getCanvasPoint = useCallback((event: { clientX: number; clientY: number; currentTarget: HTMLCanvasElement }) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (canvasSize.width / rect.width),
      y: (event.clientY - rect.top) * (canvasSize.height / rect.height),
    };
  }, [canvasSize.height, canvasSize.width]);

  const screenToWorld = useCallback((point: { x: number; y: number }) => ({
    x: (point.x - panOffset.x) / mapZoom,
    y: (point.y - panOffset.y) / mapZoom,
  }), [mapZoom, panOffset.x, panOffset.y]);

  const keepOriginReachable = useCallback((nextPan: { x: number; y: number }) => ({
    x: Math.min(gridMapGridSize, nextPan.x),
    y: Math.min(gridMapGridSize, nextPan.y),
  }), [gridMapGridSize]);

  const hexRadius = gridMapGridSize / Math.sqrt(3);
  const hexVerticalSpacing = hexRadius * 1.5;

  const getCellCenter = useCallback((cell: GridMapPoint): PixelPoint => {
    if (gridMapGridType === 'square') {
      return {
        x: (cell.column + 0.5) * gridMapGridSize,
        y: (cell.row + 0.5) * gridMapGridSize,
      };
    }

    const row = Math.round(cell.row);
    return {
      x: (cell.column + 0.5 + (row % 2 === 0 ? 0 : 0.5)) * gridMapGridSize,
      y: hexRadius + row * hexVerticalSpacing,
    };
  }, [gridMapGridSize, gridMapGridType, hexRadius, hexVerticalSpacing]);

  const getTokenCenter = useCallback((token: GridMapToken): PixelPoint => {
    if (gridMapGridType === 'hex' || !token.size || token.size === 'tiny' || token.size === 'medium') {
      return getCellCenter(token);
    }

    const diameter = getTokenDiameterInCells(token.size, gridMapGridType);
    return {
      x: (token.column + diameter / 2) * gridMapGridSize,
      y: (token.row + diameter / 2) * gridMapGridSize,
    };
  }, [getCellCenter, gridMapGridSize, gridMapGridType]);

  const snapToCell = useCallback((point: { x: number; y: number }): GridMapPoint => {
    if (gridMapGridType === 'hex') {
      const localX = point.x - gridMapGridSize / 2;
      const localY = point.y - hexRadius;
      const axial = roundAxial(
        (Math.sqrt(3) / 3 * localX - localY / 3) / hexRadius,
        (2 / 3 * localY) / hexRadius,
      );
      const row = Math.max(0, axial.r);
      const column = Math.max(0, axial.q + (row - (row & 1)) / 2);
      return { column, row };
    }

    return {
      column: Math.max(0, Math.floor(point.x / gridMapGridSize)),
      row: Math.max(0, Math.floor(point.y / gridMapGridSize)),
    };
  }, [gridMapGridSize, gridMapGridType, hexRadius]);

  const snapTokenAnchor = useCallback((point: PixelPoint, size: GridMapTokenSize = 'medium'): GridMapPoint => {
    if (gridMapGridType === 'hex' || size === 'tiny' || size === 'medium') return snapToCell(point);
    const diameter = getTokenDiameterInCells(size, gridMapGridType);
    return {
      column: Math.max(0, Math.round(point.x / gridMapGridSize - diameter / 2)),
      row: Math.max(0, Math.round(point.y / gridMapGridSize - diameter / 2)),
    };
  }, [gridMapGridSize, gridMapGridType, snapToCell]);

  const snapToHexAnchor = useCallback((point: PixelPoint, includeEdgeMidpoints: boolean, includeCenter: boolean): GridMapPoint => {
    const baseCell = snapToCell(point);
    let nearestPoint: PixelPoint | null = null;
    let nearestDistance = Infinity;

    for (let row = Math.max(0, baseCell.row - 2); row <= baseCell.row + 2; row += 1) {
      for (let column = Math.max(0, baseCell.column - 2); column <= baseCell.column + 2; column += 1) {
        const center = getCellCenter({ column, row });
        const vertices = Array.from({ length: 6 }, (_, index) => {
          const angle = -Math.PI / 2 + index * Math.PI / 3;
          return {
            x: center.x + Math.cos(angle) * hexRadius,
            y: center.y + Math.sin(angle) * hexRadius,
          };
        });
        const candidates = [...vertices];
        if (includeEdgeMidpoints) {
          for (let index = 0; index < vertices.length; index += 1) {
            const next = vertices[(index + 1) % vertices.length];
            candidates.push({
              x: (vertices[index].x + next.x) / 2,
              y: (vertices[index].y + next.y) / 2,
            });
          }
        }
        if (includeCenter) candidates.push(center);

        for (const candidate of candidates) {
          if (candidate.x < 0 || candidate.y < 0) continue;
          const distance = Math.hypot(point.x - candidate.x, point.y - candidate.y);
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearestPoint = candidate;
          }
        }
      }
    }

    const snapped = nearestPoint || getCellCenter(baseCell);
    return { column: snapped.x / gridMapGridSize, row: snapped.y / gridMapGridSize };
  }, [getCellCenter, gridMapGridSize, hexRadius, snapToCell]);

  const snapToIntersection = useCallback((point: { x: number; y: number }): GridMapPoint => {
    if (gridMapGridType === 'hex') return snapToHexAnchor(point, false, false);
    return {
      column: Math.max(0, Math.round(point.x / gridMapGridSize)),
      row: Math.max(0, Math.round(point.y / gridMapGridSize)),
    };
  }, [gridMapGridSize, gridMapGridType, snapToHexAnchor]);

  const snapToMeasurementAnchor = useCallback((point: { x: number; y: number }): GridMapPoint => {
    if (gridMapGridType === 'hex') return snapToHexAnchor(point, true, true);
    return {
      column: Math.max(0, Math.round((point.x / gridMapGridSize) * 2) / 2),
      row: Math.max(0, Math.round((point.y / gridMapGridSize) * 2) / 2),
    };
  }, [gridMapGridSize, gridMapGridType, snapToHexAnchor]);

  const findTokenAtPoint = useCallback((point: { x: number; y: number }) => {
    for (let index = visibleTokens.length - 1; index >= 0; index -= 1) {
      const token = visibleTokens[index];
      const center = tokenDrag?.tokenId === token.id ? tokenDrag.previewCenter : getTokenCenter(token);
      const centerX = center.x;
      const centerY = center.y;
      const radius = getTokenRadius(token.size, gridMapGridType, gridMapGridSize);
      if (Math.hypot(point.x - centerX, point.y - centerY) <= radius) return token;
    }
    return null;
  }, [getTokenCenter, gridMapGridSize, gridMapGridType, tokenDrag, visibleTokens]);

  const findWallAtPoint = useCallback((point: { x: number; y: number }) => {
    const tolerance = Math.max(7, gridMapWallWidth + 3) / mapZoom;
    for (let index = walls.length - 1; index >= 0; index -= 1) {
      const wall = walls[index];
      const start = { x: wall.start.column * gridMapGridSize, y: wall.start.row * gridMapGridSize };
      const end = { x: wall.end.column * gridMapGridSize, y: wall.end.row * gridMapGridSize };
      if (pointToSegmentDistance(point, start, end) <= tolerance) return wall;
    }
    return null;
  }, [gridMapGridSize, gridMapWallWidth, mapZoom, walls]);

  const isDoorVisibleToViewer = useCallback((door: GridMapWall): boolean => {
    if (!viewAsPlayer || !gridMapFogEnabled) return true;
    const midX = (door.start.column + door.end.column) / 2;
    const midY = (door.start.row + door.end.row) / 2;
    const dx = door.end.column - door.start.column;
    const dy = door.end.row - door.start.row;
    const len = Math.hypot(dx, dy) || 1;
    // Sample cells immediately on both sides of the door's midpoint and endpoints.
    const nx = (-dy / len) * 0.45;
    const ny = (dx / len) * 0.45;
    const probePoints = [
      { column: Math.floor(midX + nx), row: Math.floor(midY + ny) },
      { column: Math.floor(midX - nx), row: Math.floor(midY - ny) },
      { column: Math.floor(door.start.column), row: Math.floor(door.start.row) },
      { column: Math.floor(door.end.column), row: Math.floor(door.end.row) },
    ];
    return probePoints.some((pt) => (
      pt.column >= 0
      && pt.row >= 0
      && getCellVisibilityState(pt.column, pt.row, fogVisibilityOptions) !== 'hidden'
    ));
  }, [fogVisibilityOptions, gridMapFogEnabled, viewAsPlayer]);

  const findDoorAtPoint = useCallback((point: { x: number; y: number }) => {
    const tolerance = Math.max(10, gridMapWallWidth + 6) / mapZoom;
    for (let index = walls.length - 1; index >= 0; index -= 1) {
      const wall = walls[index];
      if (wall.kind !== 'door') continue;
      if (!isDoorVisibleToViewer(wall)) continue;
      const start = { x: wall.start.column * gridMapGridSize, y: wall.start.row * gridMapGridSize };
      const end = { x: wall.end.column * gridMapGridSize, y: wall.end.row * gridMapGridSize };
      const midX = (start.x + end.x) / 2;
      const midY = (start.y + end.y) / 2;
      if (
        Math.hypot(point.x - midX, point.y - midY) <= Math.max(11 / mapZoom, tolerance)
        || pointToSegmentDistance(point, start, end) <= tolerance
      ) {
        return wall;
      }
    }
    return null;
  }, [gridMapGridSize, gridMapWallWidth, isDoorVisibleToViewer, mapZoom, walls]);

  const setDoorOpen = useCallback((doorId: string, isOpen: boolean) => {
    if (isGuestSpectator) return;
    const nextWalls = walls.map((wall) => (
      wall.id === doorId && wall.kind === 'door' ? { ...wall, isOpen } : wall
    ));
    commitScene(tokens, nextWalls);
  }, [commitScene, isGuestSpectator, tokens, walls]);

  const openEditDialog = (tokenId: string | null) => {
    if (tokenId && tokens.some((token) => token.id === tokenId)) setTokenDialog({ mode: 'edit', tokenId });
  };

  const findOpenCell = (size: GridMapTokenSize) => {
    const visibleCenter = screenToWorld({ x: canvasSize.width / 2, y: canvasSize.height / 2 });
    const center = snapTokenAnchor(visibleCenter, size);
    const occupied = new Set(tokens.map((token) => `${token.column}:${token.row}`));
    const candidates: GridMapPoint[] = [];

    for (let radius = 0; radius <= 12; radius += 1) {
      for (let row = Math.max(0, center.row - radius); row <= center.row + radius; row += 1) {
        for (let column = Math.max(0, center.column - radius); column <= center.column + radius; column += 1) {
          candidates.push({ column, row });
        }
      }
    }

    candidates.sort((first, second) => (
      Math.abs(first.column - center.column) + Math.abs(first.row - center.row)
      - Math.abs(second.column - center.column) - Math.abs(second.row - center.row)
    ));
    return candidates.find((candidate) => !occupied.has(`${candidate.column}:${candidate.row}`)) || center;
  };

  const saveTokenDialog = (draft: GridMapTokenDraft) => {
    if (tokenDialog?.mode === 'edit') {
      const { tokenId } = tokenDialog;
      commitScene(tokens.map((token) => token.id === tokenId ? { ...token, ...draft } : token), walls);
    } else {
      const cell = findOpenCell(draft.size || 'medium');
      const token: GridMapToken = { id: uuidv4(), ...draft, ...cell };
      commitScene([...tokens, token], walls);
      setSelectedTokenId(token.id);
      setTool('select');
    }

    setTokenDialog(null);
  };

  const deleteDialogToken = () => {
    if (tokenDialog?.mode !== 'edit') return;
    const { tokenId } = tokenDialog;
    commitScene(tokens.filter((token) => token.id !== tokenId), walls);
    if (selectedTokenId === tokenId) setSelectedTokenId(null);
    setTokenDialog(null);
  };

  const eraseAtPoint = (point: { x: number; y: number }) => {
    if (isGuestSpectator) return;
    const token = findTokenAtPoint(point);
    if (token) {
      commitScene(tokens.filter((candidate) => candidate.id !== token.id), walls);
      if (selectedTokenId === token.id) setSelectedTokenId(null);
      return;
    }

    if (!canEditGmLayers) return;

    const template = [...templates].reverse().find((candidate) => hitTestTemplate(candidate, point, gridMapGridSize));
    if (template) {
      commitScene(tokens, walls, true, templates.filter((candidate) => candidate.id !== template.id));
      return;
    }

    const wall = findWallAtPoint(point);
    if (wall) commitScene(tokens, walls.filter((candidate) => candidate.id !== wall.id));
  };

  const pinCurrentMeasurement = () => {
    if (!measurement || measureMode === 'ruler' || !canEditGmLayers) return;
    if (pointsEqual(measurement.start, measurement.end)) return;
    const nextTemplate: GridMapTemplate = {
      id: uuidv4(),
      shape: measureMode,
      origin: measurement.start,
      target: measurement.end,
      color: aoeColor,
      opacity: 0.28,
      lineWidthCells: 1,
    };
    commitScene(tokens, walls, true, [...templates, nextTemplate]);
    setMeasurement(null);
  };

  const applyCalibration = () => {
    const result = computeCalibratedBackground({
      boxLeftPx: calibrationBox.left,
      boxTopPx: calibrationBox.top,
      boxWidthPx: calibrationBox.width,
      boxHeightPx: calibrationBox.height,
      cellsX: calibrationCells,
      cellsY: calibrationCells,
      currentWidthCells: gridMapBackgroundWidthCells,
      currentOffsetX: gridMapBackgroundOffsetX,
      currentOffsetY: gridMapBackgroundOffsetY,
      gridSize: gridMapGridSize,
    });
    if (result) {
      updateWidgetData(widget.id, result);
    }
    setTool('select');
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!canInteract || (event.button !== 0 && event.button !== 1)) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    activePointerRef.current = event.pointerId;
    const canvasPoint = getCanvasPoint(event);
    const point = screenToWorld(canvasPoint);

    if (tool === 'pan' || event.button === 1) {
      if (viewLocked) {
        releaseActivePointer();
        return;
      }
      setPanDrag({ pointerId: event.pointerId, pointerOrigin: canvasPoint, panOrigin: panOffset });
      return;
    }

    if (pendingTokenPlacement && canEditGmLayers && event.button === 0) {
      const cell = snapTokenAnchor(point, 'medium');
      const token: GridMapToken = {
        id: uuidv4(),
        name: pendingTokenPlacement.name,
        color: pendingTokenPlacement.color,
        size: 'medium',
        column: cell.column,
        row: cell.row,
        showName: true,
        linkedParticipantId: pendingTokenPlacement.participantId,
        linkedInitiativeName: pendingTokenPlacement.name,
      };
      commitScene([...tokens, token], walls);
      setSelectedTokenId(token.id);
      setTool('select');
      setPendingTokenPlacement(null);
      setPlacementHoverCell(null);
      releaseActivePointer();
      return;
    }

    if (tool === 'calibrate' && canEditGmLayers) {
      const handleX = calibrationBox.left + calibrationBox.width;
      const handleY = calibrationBox.top + calibrationBox.height;
      const handleRadius = 14 / mapZoom;
      if (Math.hypot(point.x - handleX, point.y - handleY) <= handleRadius) {
        setCalibrationDrag({ pointerId: event.pointerId, mode: 'resize', originPointer: point, originBox: { ...calibrationBox } });
        return;
      }
      if (
        point.x >= calibrationBox.left
        && point.x <= handleX
        && point.y >= calibrationBox.top
        && point.y <= handleY
      ) {
        setCalibrationDrag({ pointerId: event.pointerId, mode: 'move', originPointer: point, originBox: { ...calibrationBox } });
        return;
      }
      // Clicking elsewhere repositions the top-left of the box.
      setCalibrationBox((box) => ({ ...box, left: Math.max(0, point.x), top: Math.max(0, point.y) }));
      releaseActivePointer();
      return;
    }

    if (tool === 'fog' && canEditGmLayers) {
      if (!gridMapFogEnabled) {
        updateWidgetData(widget.id, { gridMapFogEnabled: true });
      }
      const cell = snapToCell(point);
      if (fogShape === 'brush') {
        const brushed = collectFogBrushCells(cell, fogBrushRadius);
        const nextFog = applyFogCells(fogCells, brushed, gridMapFogDefaultHidden, fogAction);
        commitScene(tokens, walls, true, templates, nextFog);
        setFogDrag({ pointerId: event.pointerId, start: cell, current: cell });
      } else {
        setFogDrag({ pointerId: event.pointerId, start: cell, current: cell });
      }
      return;
    }

    if (tool === 'select') {
      const token = findTokenAtPoint(point);
      setSelectedTokenId(token?.id || null);
      if (token && !isGuestSpectator) {
        const center = getTokenCenter(token);
        setTokenDrag({
          pointerId: event.pointerId,
          tokenId: token.id,
          origin: { column: token.column, row: token.row },
          current: { column: token.column, row: token.row },
          pointerOffset: { x: point.x - center.x, y: point.y - center.y },
          previewCenter: center,
        });
        return;
      }
      if (!token && !isGuestSpectator) {
        const door = findDoorAtPoint(point);
        if (door) {
          releaseActivePointer();
          if (door.isOpen) {
            setDoorOpen(door.id, false);
          } else {
            setConfirmOpenDoorId(door.id);
          }
        }
      }
      return;
    }

    if (tool === 'wall' && canEditGmLayers) {
      const start = snapToIntersection(point);
      setWallDraft({ pointerId: event.pointerId, start, end: start });
      return;
    }

    if (tool === 'measure') {
      const start = snapToMeasurementAnchor(point);
      setMeasurement({ pointerId: event.pointerId, start, end: start });
      return;
    }

    eraseAtPoint(point);
    releaseActivePointer();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!canInteract) return;
    const canvasPoint = getCanvasPoint(event);
    const point = screenToWorld(canvasPoint);

    if (panDrag?.pointerId === event.pointerId) {
      event.preventDefault();
      event.stopPropagation();
      setPanOffset(keepOriginReachable({
        x: panDrag.panOrigin.x + canvasPoint.x - panDrag.pointerOrigin.x,
        y: panDrag.panOrigin.y + canvasPoint.y - panDrag.pointerOrigin.y,
      }));
      return;
    }

    if (calibrationDrag?.pointerId === event.pointerId) {
      event.preventDefault();
      event.stopPropagation();
      const dx = point.x - calibrationDrag.originPointer.x;
      const dy = point.y - calibrationDrag.originPointer.y;
      if (calibrationDrag.mode === 'move') {
        setCalibrationBox({
          ...calibrationDrag.originBox,
          left: Math.max(0, calibrationDrag.originBox.left + dx),
          top: Math.max(0, calibrationDrag.originBox.top + dy),
        });
      } else {
        const minSize = 16;
        const size = Math.max(minSize, Math.max(calibrationDrag.originBox.width + dx, calibrationDrag.originBox.height + dy));
        setCalibrationBox({
          ...calibrationDrag.originBox,
          width: size,
          height: size,
        });
      }
      return;
    }

    if (fogDrag?.pointerId === event.pointerId) {
      event.preventDefault();
      event.stopPropagation();
      const cell = snapToCell(point);
      if (!pointsEqual(fogDrag.current, cell)) {
        setFogDrag({ ...fogDrag, current: cell });
        if (fogShape === 'brush') {
          const brushed = collectFogBrushCells(cell, fogBrushRadius);
          const nextFog = applyFogCells(fogCells, brushed, gridMapFogDefaultHidden, fogAction);
          setFogCells(nextFog);
          updateWidgetData(widget.id, { gridMapFogCells: nextFog });
        }
      }
      return;
    }

    if (tokenDrag?.pointerId === event.pointerId) {
      event.preventDefault();
      event.stopPropagation();
      const firstCellCenter = getCellCenter({ column: 0, row: 0 });
      const previewCenter = {
        x: Math.max(firstCellCenter.x, point.x - tokenDrag.pointerOffset.x),
        y: Math.max(firstCellCenter.y, point.y - tokenDrag.pointerOffset.y),
      };
      const draggedToken = tokens.find((token) => token.id === tokenDrag.tokenId);
      setTokenDrag({ ...tokenDrag, current: snapTokenAnchor(previewCenter, draggedToken?.size), previewCenter });
      return;
    }

    if (wallDraft?.pointerId === event.pointerId) {
      event.preventDefault();
      event.stopPropagation();
      setWallDraft({ ...wallDraft, end: snapToIntersection(point) });
      return;
    }

    if (measurement?.pointerId === event.pointerId) {
      event.preventDefault();
      event.stopPropagation();
      setMeasurement({ ...measurement, end: snapToMeasurementAnchor(point) });
      return;
    }

    if (pendingTokenPlacement && canEditGmLayers) {
      const nextCell = snapTokenAnchor(point, 'medium');
      setPlacementHoverCell((prev) => (prev && pointsEqual(prev, nextCell) ? prev : nextCell));
      return;
    }

    const hoveredToken = findTokenAtPoint(point);
    setHoveredTokenId(hoveredToken?.id || null);
    setHoveredDoorId(!hoveredToken && tool === 'select' && !isGuestSpectator ? (findDoorAtPoint(point)?.id || null) : null);
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (panDrag?.pointerId === event.pointerId) {
      setPanDrag(null);
    } else if (calibrationDrag?.pointerId === event.pointerId) {
      setCalibrationDrag(null);
    } else if (fogDrag?.pointerId === event.pointerId) {
      if (fogShape === 'box') {
        const rectCells = collectFogRectCells(fogDrag.start, fogDrag.current);
        const nextFog = applyFogCells(fogCells, rectCells, gridMapFogDefaultHidden, fogAction);
        commitScene(tokens, walls, true, templates, nextFog);
      }
      setFogDrag(null);
    } else if (tokenDrag?.pointerId === event.pointerId) {
      const destination = tokenDrag.current;
      if (!pointsEqual(tokenDrag.origin, destination)) {
        const nextTokens = tokens.map((token) => token.id === tokenDrag.tokenId ? { ...token, ...destination } : token);
        commitScene(nextTokens, walls);
      }
      setTokenDrag(null);
    } else if (wallDraft?.pointerId === event.pointerId) {
      const end = snapToIntersection(screenToWorld(getCanvasPoint(event)));
      if (!pointsEqual(wallDraft.start, end)) {
        if (wallMode === 'door') {
          const nextWalls = insertDoorIntoWalls(walls, wallDraft.start, end, () => uuidv4());
          commitScene(tokens, nextWalls);
        } else {
          let addedWalls: GridMapWall[] = [];
          if (wallMode === 'rectangle') {
            addedWalls = buildRectangleWalls(wallDraft.start, end, () => uuidv4());
          } else if (wallMode === 'circle') {
            addedWalls = buildCircleWalls(wallDraft.start, end, () => uuidv4());
          } else {
            addedWalls = [{ id: uuidv4(), start: wallDraft.start, end, kind: 'wall' }];
          }
          if (addedWalls.length > 0) {
            commitScene(tokens, [...walls, ...addedWalls]);
          }
        }
      }
      setWallDraft(null);
    } else if (measurement?.pointerId === event.pointerId) {
      const end = snapToMeasurementAnchor(screenToWorld(getCanvasPoint(event)));
      setMeasurement(pointsEqual(measurement.start, end) ? null : { ...measurement, pointerId: null, end });
    }
    releaseActivePointer();
  };

  const cancelPointerGesture = () => {
    releaseActivePointer();
    setTokenDrag(null);
    setWallDraft(null);
    setFogDrag(null);
    setCalibrationDrag(null);
    if (measurement?.pointerId !== null) setMeasurement(null);
    setPanDrag(null);
  };

  const undo = () => {
    const previous = undoHistory[undoHistory.length - 1];
    if (!previous) return;
    setUndoHistory((history) => history.slice(0, -1));
    setSelectedTokenId(null);
    commitScene(previous.tokens, previous.walls, false, previous.templates, previous.fogCells);
  };

  const clearScene = () => {
    commitScene([], [], true, [], []);
    setSelectedTokenId(null);
    setShowClearConfirm(false);
  };

  const moveSelectedToken = (columnDelta: number, rowDelta: number) => {
    if (!selectedTokenId) return;
    const selected = tokens.find((token) => token.id === selectedTokenId);
    if (!selected) return;
    const destination = {
      column: Math.max(0, selected.column + columnDelta),
      row: Math.max(0, selected.row + rowDelta),
    };
    if (pointsEqual(selected, destination)) return;
    commitScene(tokens.map((token) => token.id === selected.id ? { ...token, ...destination } : token), walls);
  };

  const setZoomAroundPoint = useCallback((nextZoom: number, anchor: { x: number; y: number }) => {
    const clampedZoom = Math.max(MIN_MAP_ZOOM, Math.min(MAX_MAP_ZOOM, nextZoom));
    const worldAnchor = screenToWorld(anchor);
    setMapZoom(clampedZoom);
    setPanOffset(keepOriginReachable({
      x: anchor.x - worldAnchor.x * clampedZoom,
      y: anchor.y - worldAnchor.y * clampedZoom,
    }));
  }, [keepOriginReachable, screenToWorld]);

  const zoomBy = (factor: number) => {
    if (viewLocked) return;
    setZoomAroundPoint(mapZoom * factor, { x: canvasSize.width / 2, y: canvasSize.height / 2 });
  };

  const resetView = () => {
    if (viewLocked) return;
    setPanOffset({ x: 0, y: 0 });
    setMapZoom(1);
  };

  const toggleViewLock = () => {
    setViewLocked((locked) => {
      const next = !locked;
      if (next) {
        setPanDrag(null);
        setTool((current) => (current === 'pan' ? 'select' : current));
      }
      return next;
    });
  };

  const handleWheel = useCallback((event: WheelEvent) => {
    if (!canInteract || viewLocked) return;
    event.preventDefault();
    event.stopPropagation();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const point = {
      x: (event.clientX - rect.left) * (canvasSize.width / rect.width),
      y: (event.clientY - rect.top) * (canvasSize.height / rect.height),
    };
    setZoomAroundPoint(mapZoom * Math.exp(-event.deltaY * 0.0015), point);
  }, [canInteract, canvasSize.height, canvasSize.width, mapZoom, setZoomAroundPoint, viewLocked]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, [handleWheel]);

  const handleCanvasKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (!canInteract || isGuestSpectator || !selectedTokenId) return;
    const movement: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    if (movement[event.key]) {
      event.preventDefault();
      moveSelectedToken(...movement[event.key]);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      openEditDialog(selectedTokenId);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      commitScene(tokens.filter((token) => token.id !== selectedTokenId), walls);
      setSelectedTokenId(null);
    }
  };

  const drawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    const pixelRatio = Math.min(3, (window.devicePixelRatio || 1) * Math.max(1, sheetScale));
    const backingWidth = Math.max(1, Math.ceil(canvasSize.width * pixelRatio));
    const backingHeight = Math.max(1, Math.ceil(canvasSize.height * pixelRatio));
    if (canvas.width !== backingWidth) canvas.width = backingWidth;
    if (canvas.height !== backingHeight) canvas.height = backingHeight;
    if (canvas.style.width !== `${canvasSize.width}px`) canvas.style.width = `${canvasSize.width}px`;
    if (canvas.style.height !== `${canvasSize.height}px`) canvas.style.height = `${canvasSize.height}px`;
    context.setTransform(backingWidth / canvasSize.width, 0, 0, backingHeight / canvasSize.height, 0, 0);
    context.clearRect(0, 0, canvasSize.width, canvasSize.height);

    const styles = getComputedStyle(canvas);
    context.fillStyle = gridMapBackgroundColor || styles.getPropertyValue('--color-paper').trim() || '#ffffff';
    context.fillRect(0, 0, canvasSize.width, canvasSize.height);

    context.save();
    context.translate(panOffset.x, panOffset.y);
    context.scale(mapZoom, mapZoom);

    const backgroundImage = getTokenImage(gridMapBackgroundImage);
    if (backgroundImage) {
      const imageWidth = Math.max(1, gridMapBackgroundWidthCells) * gridMapGridSize;
      context.globalAlpha = Math.min(1, Math.max(0, gridMapBackgroundOpacity));
      context.drawImage(
        backgroundImage,
        gridMapBackgroundOffsetX * gridMapGridSize,
        gridMapBackgroundOffsetY * gridMapGridSize,
        imageWidth,
        imageWidth * (backgroundImage.naturalHeight / backgroundImage.naturalWidth),
      );
      context.globalAlpha = 1;
    }

    const worldLeft = Math.max(0, -panOffset.x / mapZoom);
    const worldTop = Math.max(0, -panOffset.y / mapZoom);
    const worldRight = (canvasSize.width - panOffset.x) / mapZoom;
    const worldBottom = (canvasSize.height - panOffset.y) / mapZoom;
    const gridAlpha = Math.min(1, Math.max(0, gridMapGridOpacity));
    const gridLineWidth = Math.max(0.5, gridMapGridLineWidth) / mapZoom;
    context.lineCap = gridMapGridStyle === 'dotted' ? 'round' : 'butt';
    context.setLineDash(
      gridMapGridStyle === 'dashed' ? [6 / mapZoom, 4 / mapZoom]
        : gridMapGridStyle === 'dotted' ? [0.01, 4 / mapZoom]
          : [],
    );
    if (gridMapShowGrid && gridMapGridType === 'hex') {
      const startRow = Math.max(0, Math.floor((worldTop - hexRadius * 2) / hexVerticalSpacing));
      const endRow = Math.ceil(worldBottom / hexVerticalSpacing) + 1;
      context.lineWidth = gridLineWidth;
      context.strokeStyle = gridMapGridColor;
      context.globalAlpha = 0.58 * gridAlpha;
      for (let row = startRow; row <= endRow; row += 1) {
        const rowOffset = row % 2 === 0 ? 0 : 0.5;
        const startColumn = Math.max(0, Math.floor(worldLeft / gridMapGridSize - rowOffset) - 1);
        const endColumn = Math.ceil(worldRight / gridMapGridSize - rowOffset) + 1;
        for (let column = startColumn; column <= endColumn; column += 1) {
          tracePointyHex(context, getCellCenter({ column, row }), hexRadius);
          context.stroke();
        }
      }
    } else if (gridMapShowGrid) {
      const startColumn = Math.max(0, Math.floor(worldLeft / gridMapGridSize));
      const startRow = Math.max(0, Math.floor(worldTop / gridMapGridSize));
      const endColumn = Math.ceil(worldRight / gridMapGridSize) + 1;
      const endRow = Math.ceil(worldBottom / gridMapGridSize) + 1;

      context.lineWidth = gridLineWidth;
      for (let column = startColumn; column <= endColumn; column += 1) {
        const x = column * gridMapGridSize;
        context.globalAlpha = (gridMapMajorLineEvery > 0 && column % gridMapMajorLineEvery === 0 ? 0.85 : 0.38) * gridAlpha;
        context.strokeStyle = gridMapGridColor;
        context.beginPath();
        context.moveTo(x, worldTop);
        context.lineTo(x, worldBottom);
        context.stroke();
      }
      for (let row = startRow; row <= endRow; row += 1) {
        const y = row * gridMapGridSize;
        context.globalAlpha = (gridMapMajorLineEvery > 0 && row % gridMapMajorLineEvery === 0 ? 0.85 : 0.38) * gridAlpha;
        context.strokeStyle = gridMapGridColor;
        context.beginPath();
        context.moveTo(worldLeft, y);
        context.lineTo(worldRight, y);
        context.stroke();
      }
    }
    context.globalAlpha = 1;
    context.setLineDash([]);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    for (const wall of walls) {
      const startX = wall.start.column * gridMapGridSize;
      const startY = wall.start.row * gridMapGridSize;
      const endX = wall.end.column * gridMapGridSize;
      const endY = wall.end.row * gridMapGridSize;
      if (wall.kind === 'door') {
        if (!isDoorVisibleToViewer(wall)) continue;
        const hovered = wall.id === hoveredDoorId;
        context.save();
        if (wall.isOpen) {
          // Open doorway: subtle dashed amber threshold + swung-open door leaf.
          context.strokeStyle = hovered ? '#4ade80' : 'rgba(245, 158, 11, 0.55)';
          context.lineWidth = Math.max(2, gridMapWallWidth * 0.65);
          context.setLineDash([5 / mapZoom, 4 / mapZoom]);
          context.beginPath();
          context.moveTo(startX, startY);
          context.lineTo(endX, endY);
          context.stroke();
          context.setLineDash([]);

          const angle = Math.atan2(endY - startY, endX - startX) - Math.PI * 0.4;
          const length = Math.hypot(endX - startX, endY - startY);
          context.strokeStyle = hovered ? '#22c55e' : '#b45309';
          context.lineWidth = Math.max(2.5, gridMapWallWidth * 0.85);
          context.beginPath();
          context.moveTo(startX, startY);
          context.lineTo(startX + Math.cos(angle) * length * 0.85, startY + Math.sin(angle) * length * 0.85);
          context.stroke();
        } else {
          // Closed door: solid warm wood/amber bar with dark border.
          context.strokeStyle = hovered ? '#fde047' : 'rgba(15, 23, 42, 0.65)';
          context.lineWidth = gridMapWallWidth + (hovered ? 6 : 4);
          context.beginPath();
          context.moveTo(startX, startY);
          context.lineTo(endX, endY);
          context.stroke();
          context.strokeStyle = hovered ? '#f59e0b' : '#b45309';
          context.lineWidth = gridMapWallWidth + 1;
          context.beginPath();
          context.moveTo(startX, startY);
          context.lineTo(endX, endY);
          context.stroke();
        }
        context.restore();
        continue;
      }
      context.strokeStyle = 'rgba(15, 23, 42, 0.45)';
      context.lineWidth = gridMapWallWidth + 3;
      context.beginPath();
      context.moveTo(startX, startY);
      context.lineTo(endX, endY);
      context.stroke();
      context.strokeStyle = gridMapWallColor;
      context.lineWidth = gridMapWallWidth;
      context.beginPath();
      context.moveTo(startX, startY);
      context.lineTo(endX, endY);
      context.stroke();
    }
    if (wallDraft) {
      const sx = wallDraft.start.column * gridMapGridSize;
      const sy = wallDraft.start.row * gridMapGridSize;
      const ex = wallDraft.end.column * gridMapGridSize;
      const ey = wallDraft.end.row * gridMapGridSize;
      context.save();
      context.globalAlpha = 0.78;
      context.setLineDash([7 / mapZoom, 5 / mapZoom]);
      context.strokeStyle = wallMode === 'door' ? '#f59e0b' : gridMapWallColor;
      context.lineWidth = gridMapWallWidth;
      context.beginPath();
      if (wallMode === 'rectangle') {
        context.rect(Math.min(sx, ex), Math.min(sy, ey), Math.abs(ex - sx), Math.abs(ey - sy));
      } else if (wallMode === 'circle') {
        const radius = Math.hypot(ex - sx, ey - sy);
        context.arc(sx, sy, radius, 0, Math.PI * 2);
      } else {
        context.moveTo(sx, sy);
        context.lineTo(ex, ey);
      }
      context.stroke();
      context.restore();
    }

    const drawTemplateShape = (
      template: Pick<GridMapTemplate, 'shape' | 'origin' | 'target' | 'color' | 'opacity' | 'lineWidthCells'>,
      isDraft: boolean,
    ) => {
      const ox = template.origin.column * gridMapGridSize;
      const oy = template.origin.row * gridMapGridSize;
      const tx = template.target.column * gridMapGridSize;
      const ty = template.target.row * gridMapGridSize;
      const radiusPx = Math.hypot(tx - ox, ty - oy);
      if (radiusPx < 2) return;

      const color = template.color || '#ef4444';
      const fillAlpha = template.opacity ?? 0.28;
      const affected = getTemplateAffectedCells(template, gridMapGridType);

      context.save();
      // Highlight affected grid cells subtly.
      context.fillStyle = color;
      context.globalAlpha = fillAlpha * 0.6;
      for (const cell of affected) {
        if (gridMapGridType === 'hex') {
          tracePointyHex(context, getCellCenter(cell), hexRadius);
          context.fill();
        } else {
          context.fillRect(cell.column * gridMapGridSize, cell.row * gridMapGridSize, gridMapGridSize, gridMapGridSize);
        }
      }

      // Draw crisp geometric outline of the AoE shape.
      context.globalAlpha = fillAlpha;
      context.fillStyle = color;
      context.strokeStyle = color;
      context.lineWidth = (isDraft ? 2.5 : 2) / mapZoom;
      if (isDraft) context.setLineDash([7 / mapZoom, 4 / mapZoom]);

      context.beginPath();
      if (template.shape === 'circle') {
        context.arc(ox, oy, radiusPx, 0, Math.PI * 2);
      } else if (template.shape === 'cone') {
        const halfAngle = Math.atan(0.5);
        const angle = Math.atan2(ty - oy, tx - ox);
        context.moveTo(ox, oy);
        context.arc(ox, oy, radiusPx, angle - halfAngle, angle + halfAngle);
        context.closePath();
      } else if (template.shape === 'line') {
        const halfWidth = Math.max(0.5, (template.lineWidthCells ?? 1) / 2) * gridMapGridSize;
        const ux = (tx - ox) / radiusPx;
        const uy = (ty - oy) / radiusPx;
        const px = -uy * halfWidth;
        const py = ux * halfWidth;
        context.moveTo(ox + px, oy + py);
        context.lineTo(tx + px, ty + py);
        context.lineTo(tx - px, ty - py);
        context.lineTo(ox - px, oy - py);
        context.closePath();
      } else {
        const side = Math.max(Math.abs(tx - ox), Math.abs(ty - oy));
        const sx = tx >= ox ? ox : ox - side;
        const sy = ty >= oy ? oy : oy - side;
        context.rect(sx, sy, side, side);
      }
      context.fill();
      context.globalAlpha = 0.92;
      context.stroke();
      context.setLineDash([]);

      // Distance + affected cell count pill.
      const labelText = getTemplateDistanceLabel(template, gridMapCellDistance, gridMapDistanceUnit, gridMapGridType);
      const fontSize = 11 / mapZoom;
      const padX = 6 / mapZoom;
      const badgeH = 20 / mapZoom;
      context.font = `700 ${fontSize}px sans-serif`;
      const badgeW = context.measureText(labelText).width + padX * 2;
      const cx = (ox + tx) / 2;
      const cy = (oy + ty) / 2;
      context.fillStyle = 'rgba(15, 23, 42, 0.88)';
      context.beginPath();
      context.roundRect(cx - badgeW / 2, cy - badgeH / 2, badgeW, badgeH, 5 / mapZoom);
      context.fill();
      context.fillStyle = '#ffffff';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(labelText, cx, cy);
      context.restore();
    };

    for (const template of templates) {
      drawTemplateShape(template, false);
    }

    // Fog of War overlay is drawn BEFORE visible tokens so visible tokens, HP bars, names, and attribute pills always sit cleanly above the fog.
    if (gridMapFogEnabled) {
      context.save();
      const hiddenFill = viewAsPlayer ? '#0f172a' : 'rgba(15, 23, 42, 0.56)';
      const exploredFill = viewAsPlayer ? 'rgba(15, 23, 42, 0.62)' : 'rgba(15, 23, 42, 0.25)';
      if (gridMapGridType === 'hex') {
        const startRow = Math.max(0, Math.floor((worldTop - hexRadius * 2) / hexVerticalSpacing));
        const endRow = Math.ceil(worldBottom / hexVerticalSpacing) + 1;
        for (let row = startRow; row <= endRow; row += 1) {
          const rowOffset = row % 2 === 0 ? 0 : 0.5;
          const startColumn = Math.max(0, Math.floor(worldLeft / gridMapGridSize - rowOffset) - 1);
          const endColumn = Math.ceil(worldRight / gridMapGridSize - rowOffset) + 1;
          for (let column = startColumn; column <= endColumn; column += 1) {
            const state = getCellVisibilityState(column, row, fogVisibilityOptions);
            if (state === 'visible') continue;
            context.fillStyle = state === 'explored' ? exploredFill : hiddenFill;
            tracePointyHex(context, getCellCenter({ column, row }), hexRadius + 0.5);
            context.fill();
          }
        }
      } else {
        const startColumn = Math.max(0, Math.floor(worldLeft / gridMapGridSize));
        const startRow = Math.max(0, Math.floor(worldTop / gridMapGridSize));
        const endColumn = Math.ceil(worldRight / gridMapGridSize) + 1;
        const endRow = Math.ceil(worldBottom / gridMapGridSize) + 1;
        for (let row = startRow; row <= endRow; row += 1) {
          for (let column = startColumn; column <= endColumn; column += 1) {
            const state = getCellVisibilityState(column, row, fogVisibilityOptions);
            if (state === 'visible') continue;
            context.fillStyle = state === 'explored' ? exploredFill : hiddenFill;
            context.fillRect(
              column * gridMapGridSize,
              row * gridMapGridSize,
              gridMapGridSize + 0.5,
              gridMapGridSize + 0.5,
            );
          }
        }
      }
      context.restore();
    }

    // Draw interactive door handle badges ABOVE Fog of War so visible doors on fog boundaries are unmistakably clickable.
    for (const wall of walls) {
      if (wall.kind !== 'door' || !isDoorVisibleToViewer(wall)) continue;
      const midX = ((wall.start.column + wall.end.column) / 2) * gridMapGridSize;
      const midY = ((wall.start.row + wall.end.row) / 2) * gridMapGridSize;
      const hovered = wall.id === hoveredDoorId;
      const badgeR = (hovered ? 7.5 : 6) / Math.sqrt(Math.max(1, mapZoom));
      context.save();
      context.beginPath();
      context.arc(midX, midY, badgeR, 0, Math.PI * 2);
      context.fillStyle = wall.isOpen ? '#22c55e' : '#f59e0b';
      context.fill();
      context.lineWidth = 1.75 / Math.sqrt(Math.max(1, mapZoom));
      context.strokeStyle = hovered ? '#ffffff' : '#0f172a';
      context.stroke();
      // Small inner dot (closed) or hollow ring (open).
      context.beginPath();
      context.arc(midX, midY, badgeR * 0.35, 0, Math.PI * 2);
      context.fillStyle = wall.isOpen ? '#ffffff' : '#0f172a';
      context.fill();
      context.restore();
    }

    const accentColor = styles.getPropertyValue('--color-accent').trim() || '#2563eb';
    const tokenCenters = new Map(visibleTokens.map((token) => [token.id, tokenDrag?.tokenId === token.id ? tokenDrag.previewCenter : getTokenCenter(token)]));
    const drawOrder = tokenDrag
      ? [...visibleTokens.filter((token) => token.id !== tokenDrag.tokenId), ...visibleTokens.filter((token) => token.id === tokenDrag.tokenId)]
      : visibleTokens;

    for (const token of drawOrder) {
      const center = tokenCenters.get(token.id) as PixelPoint;
      const radius = getTokenRadius(token.size, gridMapGridType, gridMapGridSize);
      const activeTurn = isTokenActiveTurn(token, initiativeSummary.activeNames);

      context.save();
      if (token.hidden && !viewAsPlayer) {
        context.globalAlpha = 0.52;
      }

      if (activeTurn) {
        context.save();
        context.beginPath();
        context.arc(center.x, center.y, radius + 6, 0, Math.PI * 2);
        context.strokeStyle = '#f59e0b';
        context.lineWidth = 3.5;
        context.shadowColor = 'rgba(245, 158, 11, 0.85)';
        context.shadowBlur = 12;
        context.stroke();
        context.restore();
      }

      drawTokenBody(context, {
        center,
        radius,
        color: token.color,
        image: getTokenImage(token.image),
        selected: token.id === selectedTokenId,
        hovered: token.id === hoveredTokenId,
        accent: accentColor,
      });

      if (token.hidden && !viewAsPlayer) {
        context.beginPath();
        context.arc(center.x, center.y, radius + 2.5, 0, Math.PI * 2);
        context.setLineDash([4, 3]);
        context.strokeStyle = '#94a3b8';
        context.lineWidth = 1.5;
        context.stroke();
        context.setLineDash([]);
      }
      context.restore();
    }

    // Bars, names and pills grow more slowly than the token when zooming in (square-root falloff).
    const overlayScale = 1 / Math.sqrt(Math.max(1, mapZoom));
    const baseFontSize = Math.min(12, gridMapGridSize * 0.31);
    const mediumRadius = getTokenRadius('medium', gridMapGridType, gridMapGridSize);
    const placedCaptions: Array<{ x: number; y: number; width: number; height: number }> = [];
    const captions: Array<{ layout: CaptionLayout; x: number; y: number }> = [];

    for (const token of drawOrder) {
      const center = tokenCenters.get(token.id) as PixelPoint;
      const radius = getTokenRadius(token.size, gridMapGridType, gridMapGridSize);
      const fontSize = Math.min(18, baseFontSize * Math.max(1, Math.sqrt(radius / mediumRadius)));
      const showName = token.showName !== false;
      const innerFontSize = showName && !token.image ? getInnerTokenFontSize(context, token.name, fontSize, radius * 1.55) : null;

      if (innerFontSize !== null) {
        context.save();
        if (token.hidden && !viewAsPlayer) context.globalAlpha = 0.6;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.font = `600 ${innerFontSize}px sans-serif`;
        context.fillStyle = readableTextColor(token.color);
        context.fillText(token.name, center.x, center.y);
        context.restore();
      }

      context.save();
      context.translate(center.x, center.y);
      context.scale(overlayScale, overlayScale);
      drawTokenBars(context, token, { x: 0, y: 0 }, radius / overlayScale);
      context.restore();

      const layout = layoutTokenCaption(context, {
        token,
        showName: showName && innerFontSize === null,
        radius: radius / overlayScale,
        nameFontSize: fontSize,
        gridSize: gridMapGridSize / overlayScale,
      });
      if (!layout) continue;

      const width = layout.width * overlayScale;
      const height = layout.height * overlayScale;
      const gap = 2 * overlayScale;
      const x = center.x - width / 2;
      let y = center.y + radius + 4 * overlayScale;
      while (placedCaptions.some((caption) => (
        x < caption.x + caption.width + gap
        && x + width + gap > caption.x
        && y < caption.y + caption.height + gap
        && y + height + gap > caption.y
      ))) {
        y += height + gap;
      }
      placedCaptions.push({ x, y, width, height });
      captions.push({ layout, x, y });
    }

    for (const caption of captions) {
      context.save();
      context.translate(caption.x, caption.y);
      context.scale(overlayScale, overlayScale);
      drawTokenCaption(context, caption.layout, 0, 0);
      context.restore();
    }

    // Ghost preview when the GM is placing a connected player's token onto a chosen cell.
    if (pendingTokenPlacement && canEditGmLayers && placementHoverCell) {
      const center = getCellCenter(placementHoverCell);
      const radius = getTokenRadius('medium', gridMapGridType, gridMapGridSize);
      context.save();
      context.globalAlpha = 0.72;
      drawTokenBody(context, {
        center,
        radius,
        color: pendingTokenPlacement.color,
        image: getTokenImage(pendingTokenPlacement.portrait),
        selected: false,
        hovered: true,
        accent: accentColor,
      });
      context.globalAlpha = 0.95;
      context.beginPath();
      context.arc(center.x, center.y, radius + 4, 0, Math.PI * 2);
      context.setLineDash([5, 4]);
      context.strokeStyle = accentColor;
      context.lineWidth = 2;
      context.stroke();
      context.setLineDash([]);
      context.restore();
    }

    // Fog box drag preview.
    if (fogDrag && fogShape === 'box') {
      const minCol = Math.min(fogDrag.start.column, fogDrag.current.column);
      const maxCol = Math.max(fogDrag.start.column, fogDrag.current.column);
      const minRow = Math.min(fogDrag.start.row, fogDrag.current.row);
      const maxRow = Math.max(fogDrag.start.row, fogDrag.current.row);
      context.save();
      context.strokeStyle = fogAction === 'reveal' ? '#22c55e' : '#f97316';
      context.fillStyle = fogAction === 'reveal' ? 'rgba(34, 197, 94, 0.2)' : 'rgba(249, 115, 22, 0.2)';
      context.lineWidth = 2 / mapZoom;
      context.setLineDash([6 / mapZoom, 4 / mapZoom]);
      const rx = minCol * gridMapGridSize;
      const ry = minRow * gridMapGridSize;
      const rw = (maxCol - minCol + 1) * gridMapGridSize;
      const rh = (maxRow - minRow + 1) * gridMapGridSize;
      context.fillRect(rx, ry, rw, rh);
      context.strokeRect(rx, ry, rw, rh);
      context.restore();
    }

    // Grid Calibration interactive overlay box.
    if (tool === 'calibrate' && gridMapBackgroundImage) {
      context.save();
      context.fillStyle = 'rgba(249, 115, 22, 0.14)';
      context.strokeStyle = '#f97316';
      context.lineWidth = 2.5 / mapZoom;
      context.fillRect(calibrationBox.left, calibrationBox.top, calibrationBox.width, calibrationBox.height);
      context.strokeRect(calibrationBox.left, calibrationBox.top, calibrationBox.width, calibrationBox.height);

      // Internal N x N grid guides to align with the battlemap's printed squares.
      context.lineWidth = 1.25 / mapZoom;
      context.setLineDash([4 / mapZoom, 3 / mapZoom]);
      for (let i = 1; i < calibrationCells; i += 1) {
        const vx = calibrationBox.left + (calibrationBox.width * i) / calibrationCells;
        const hy = calibrationBox.top + (calibrationBox.height * i) / calibrationCells;
        context.beginPath();
        context.moveTo(vx, calibrationBox.top);
        context.lineTo(vx, calibrationBox.top + calibrationBox.height);
        context.moveTo(calibrationBox.left, hy);
        context.lineTo(calibrationBox.left + calibrationBox.width, hy);
        context.stroke();
      }
      context.setLineDash([]);

      // Bottom-right resize handle.
      const handleSize = 10 / mapZoom;
      context.fillStyle = '#f97316';
      context.strokeStyle = '#ffffff';
      context.lineWidth = 1.5 / mapZoom;
      context.fillRect(
        calibrationBox.left + calibrationBox.width - handleSize / 2,
        calibrationBox.top + calibrationBox.height - handleSize / 2,
        handleSize,
        handleSize,
      );
      context.strokeRect(
        calibrationBox.left + calibrationBox.width - handleSize / 2,
        calibrationBox.top + calibrationBox.height - handleSize / 2,
        handleSize,
        handleSize,
      );
      context.restore();
    }

    if (measurement) {
      if (measureMode !== 'ruler') {
        drawTemplateShape({
          shape: measureMode,
          origin: measurement.start,
          target: measurement.end,
          color: aoeColor,
          opacity: 0.3,
          lineWidthCells: 1,
        }, true);
      } else {
        const startX = measurement.start.column * gridMapGridSize;
        const startY = measurement.start.row * gridMapGridSize;
        const endX = measurement.end.column * gridMapGridSize;
        const endY = measurement.end.row * gridMapGridSize;
        const distanceLabel = measurementDistanceLabel || '';
        const markerRadius = 4 / mapZoom;

        context.save();
        context.strokeStyle = '#0ea5e9';
        context.fillStyle = '#0ea5e9';
        context.lineWidth = 2.5 / mapZoom;
        context.setLineDash([8 / mapZoom, 5 / mapZoom]);
        context.beginPath();
        context.moveTo(startX, startY);
        context.lineTo(endX, endY);
        context.stroke();
        context.setLineDash([]);
        for (const point of [{ x: startX, y: startY }, { x: endX, y: endY }]) {
          context.beginPath();
          context.arc(point.x, point.y, markerRadius, 0, Math.PI * 2);
          context.fill();
          context.lineWidth = 1.5 / mapZoom;
          context.strokeStyle = '#ffffff';
          context.stroke();
        }

        const fontSize = 12 / mapZoom;
        const horizontalPadding = 7 / mapZoom;
        const badgeHeight = 24 / mapZoom;
        context.font = `700 ${fontSize}px sans-serif`;
        const badgeWidth = context.measureText(distanceLabel).width + horizontalPadding * 2;
        const badgeX = (startX + endX) / 2 - badgeWidth / 2;
        const badgeY = (startY + endY) / 2 - badgeHeight / 2;
        context.fillStyle = 'rgba(15, 23, 42, 0.92)';
        context.beginPath();
        context.roundRect(badgeX, badgeY, badgeWidth, badgeHeight, 5 / mapZoom);
        context.fill();
        context.fillStyle = '#ffffff';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText(distanceLabel, badgeX + badgeWidth / 2, badgeY + badgeHeight / 2);
        context.restore();
      }
    }
    context.restore();
  }, [aoeColor, calibrationBox.height, calibrationBox.left, calibrationBox.top, calibrationBox.width, calibrationCells, canEditGmLayers, canvasSize.height, canvasSize.width, fogAction, fogDrag, fogShape, fogVisibilityOptions, getCellCenter, getTokenCenter, getTokenImage, gridMapBackgroundColor, gridMapBackgroundImage, gridMapBackgroundOffsetX, gridMapBackgroundOffsetY, gridMapBackgroundOpacity, gridMapBackgroundWidthCells, gridMapCellDistance, gridMapDistanceUnit, gridMapFogEnabled, gridMapGridColor, gridMapGridLineWidth, gridMapGridOpacity, gridMapGridSize, gridMapGridStyle, gridMapGridType, gridMapMajorLineEvery, gridMapShowGrid, gridMapWallColor, gridMapWallWidth, hexRadius, hexVerticalSpacing, hoveredDoorId, hoveredTokenId, imageVersion, initiativeSummary.activeNames, isDoorVisibleToViewer, mapZoom, measureMode, measurement, measurementDistanceLabel, panOffset.x, panOffset.y, pendingTokenPlacement, placementHoverCell, selectedTokenId, sheetScale, templates, tokenDrag, tool, viewAsPlayer, visibleTokens, wallDraft, wallMode, walls]);

  useEffect(() => {
    drawCanvas();
  }, [drawCanvas]);

  const toolButtonClass = (active: boolean, disabled = false) => `w-7 h-7 flex items-center justify-center border border-theme-border rounded-button transition-colors ${
    active ? 'bg-theme-accent text-theme-paper' : 'bg-theme-paper text-theme-ink hover:bg-theme-background'
  } ${disabled ? 'opacity-40 cursor-not-allowed' : ''}`;

  return (
    <div className="relative flex h-full w-full min-h-0 flex-col gap-1">
      {label && (
        <div className="widget-header flex-shrink-0">
          <div className="widget-header-title min-w-0 flex-1 truncate"><InlineFormulaText text={label} /></div>
        </div>
      )}

      {canInteract && (
        <div className="mx-1 flex flex-shrink-0 flex-col gap-1">
          <div role="toolbar" aria-label="Grid map tools" className="flex flex-wrap items-center justify-center gap-1 rounded-button border border-theme-border bg-theme-background/80 p-1 shadow-sm">
            {/* Navigation */}
            <Tooltip content="Select and move tokens">
              <button type="button" aria-label="Select and move tokens" aria-pressed={tool === 'select'} onClick={() => setTool('select')} onPointerDown={(event) => event.stopPropagation()} className={toolButtonClass(tool === 'select')}>
                <PointerIcon className="w-4 h-4" />
              </button>
            </Tooltip>
            <Tooltip content={viewLocked ? 'Map view is locked' : 'Pan map'}>
              <button type="button" aria-label="Pan map" aria-pressed={tool === 'pan'} disabled={viewLocked} onClick={() => setTool('pan')} onPointerDown={(event) => event.stopPropagation()} className={toolButtonClass(tool === 'pan', viewLocked)}>
                <HandIcon className="w-4 h-4" />
              </button>
            </Tooltip>

            {/* Tactics & Measurement */}
            <span className="mx-0.5 h-5 w-px bg-theme-border/60" aria-hidden="true" />
            <Tooltip content="Measure distance & AoE templates">
              <button type="button" aria-label="Measure distance" aria-pressed={tool === 'measure'} onClick={() => setTool('measure')} onPointerDown={(event) => event.stopPropagation()} className={toolButtonClass(tool === 'measure')}>
                <RulerIcon className="w-4 h-4" />
              </button>
            </Tooltip>

            {/* Build & GM Layers */}
            {!isGuestSpectator && (
              <>
                <span className="mx-0.5 h-5 w-px bg-theme-border/60" aria-hidden="true" />
                <Tooltip content="Add token">
                  <button type="button" aria-label="Add token" onClick={() => setTokenDialog({ mode: 'add' })} onPointerDown={(event) => event.stopPropagation()} className={toolButtonClass(false)}>
                    <PlusIcon className="w-4 h-4" />
                  </button>
                </Tooltip>
              </>
            )}
            {canEditGmLayers && (
              <>
                <Tooltip content="Fog of War">
                  <button type="button" aria-label="Fog of War" aria-pressed={tool === 'fog'} onClick={() => setTool('fog')} onPointerDown={(event) => event.stopPropagation()} className={toolButtonClass(tool === 'fog')}>
                    <CloudFog className="w-4 h-4" />
                  </button>
                </Tooltip>
                <Tooltip content="Draw walls & doors">
                  <button type="button" aria-label="Draw wall" aria-pressed={tool === 'wall'} onClick={() => setTool('wall')} onPointerDown={(event) => event.stopPropagation()} className={toolButtonClass(tool === 'wall')}>
                    <WallIcon className="w-4 h-4" />
                  </button>
                </Tooltip>
                {gridMapBackgroundImage && (
                  <Tooltip content="Calibrate background grid">
                    <button type="button" aria-label="Calibrate background grid" aria-pressed={tool === 'calibrate'} onClick={() => setTool(tool === 'calibrate' ? 'select' : 'calibrate')} onPointerDown={(event) => event.stopPropagation()} className={toolButtonClass(tool === 'calibrate')}>
                      <Crosshair className="w-4 h-4" />
                    </button>
                  </Tooltip>
                )}
              </>
            )}

            {/* Erase & History */}
            {!isGuestSpectator && (
              <>
                <span className="mx-0.5 h-5 w-px bg-theme-border/60" aria-hidden="true" />
                <Tooltip content="Erase token, template, or wall">
                  <button type="button" aria-label="Erase token or wall" aria-pressed={tool === 'erase'} onClick={() => setTool('erase')} onPointerDown={(event) => event.stopPropagation()} className={toolButtonClass(tool === 'erase')}>
                    <EraserIcon className="w-4 h-4" />
                  </button>
                </Tooltip>
                <Tooltip content="Undo last map action">
                  <button type="button" aria-label="Undo last map action" disabled={undoHistory.length === 0} onClick={undo} onPointerDown={(event) => event.stopPropagation()} className={toolButtonClass(false, undoHistory.length === 0)}>
                    <UndoIcon className="w-4 h-4" />
                  </button>
                </Tooltip>
                {canEditGmLayers && (
                  <Tooltip content="Clear map">
                    <button type="button" aria-label="Clear map" disabled={tokens.length === 0 && walls.length === 0 && templates.length === 0 && fogCells.length === 0} onClick={() => setShowClearConfirm(true)} onPointerDown={(event) => event.stopPropagation()} className={toolButtonClass(false, tokens.length === 0 && walls.length === 0 && templates.length === 0 && fogCells.length === 0)}>
                      <TrashIcon className="w-4 h-4" />
                    </button>
                  </Tooltip>
                )}
              </>
            )}
          </div>

          {tool === 'wall' && canEditGmLayers && (
            <div className="flex flex-wrap items-center justify-center gap-1 rounded-button border border-theme-border bg-theme-paper/95 px-2 py-1 text-[11px] font-body" onPointerDown={(event) => event.stopPropagation()}>
              {([
                { id: 'line', label: 'Line' },
                { id: 'rectangle', label: 'Rectangle' },
                { id: 'circle', label: 'Circle' },
                { id: 'door', label: 'Door' },
              ] as const).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setWallMode(option.id)}
                  className={`flex items-center gap-1 rounded-button border px-2 py-0.5 font-semibold transition-colors ${
                    wallMode === option.id
                      ? 'border-theme-accent bg-theme-accent text-theme-paper'
                      : 'border-theme-border bg-theme-background text-theme-ink hover:bg-theme-accent/10'
                  }`}
                >
                  {option.id === 'door' && <DoorClosed className="h-3 w-3" />}
                  {option.label}
                </button>
              ))}
              {wallMode === 'door' && (
                <span className="ml-1 text-[10px] text-theme-muted">Click a door in Select mode to open/close</span>
              )}
            </div>
          )}

          {tool === 'measure' && (
            <div className="flex flex-wrap items-center justify-center gap-1 rounded-button border border-theme-border bg-theme-paper/95 px-2 py-1 text-[11px] font-body" onPointerDown={(event) => event.stopPropagation()}>
              {(['ruler', 'circle', 'cone', 'line', 'cube'] as MeasureMode[]).map((modeOption) => (
                <button
                  key={modeOption}
                  type="button"
                  onClick={() => {
                    setMeasureMode(modeOption);
                    setMeasurement(null);
                  }}
                  className={`rounded-button border px-2 py-0.5 font-semibold transition-colors ${
                    measureMode === modeOption
                      ? 'border-theme-accent bg-theme-accent text-theme-paper'
                      : 'border-theme-border bg-theme-background text-theme-ink hover:bg-theme-accent/10'
                  }`}
                >
                  {modeOption === 'ruler' ? 'Ruler' : AOE_SHAPE_LABELS[modeOption]}
                </button>
              ))}
              {measureMode !== 'ruler' && (
                <>
                  <span className="mx-0.5 flex items-center gap-1">
                    {AOE_COLORS.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        aria-label={`Template color ${swatch}`}
                        onClick={() => setAoeColor(swatch)}
                        className={`h-4 w-4 rounded-full border ${aoeColor === swatch ? 'scale-110 border-theme-ink ring-1 ring-theme-accent' : 'border-black/30'}`}
                        style={{ backgroundColor: swatch }}
                      />
                    ))}
                  </span>
                  {canEditGmLayers && measurement && !pointsEqual(measurement.start, measurement.end) && (
                    <button
                      type="button"
                      onClick={pinCurrentMeasurement}
                      className="flex items-center gap-1 rounded-button bg-theme-accent px-2 py-0.5 font-semibold text-theme-paper hover:bg-theme-accent-hover"
                    >
                      <Pin className="h-3 w-3" />
                      Pin
                    </button>
                  )}
                </>
              )}
              {canEditGmLayers && templates.length > 0 && (
                <button
                  type="button"
                  onClick={() => commitScene(tokens, walls, true, [], fogCells)}
                  className="rounded-button border border-theme-border px-2 py-0.5 text-red-500 hover:bg-red-500/10"
                >
                  Clear AoEs ({templates.length})
                </button>
              )}
            </div>
          )}

          {tool === 'fog' && canEditGmLayers && (
            <div className="flex flex-wrap items-center justify-center gap-1 rounded-button border border-theme-border bg-theme-paper/95 px-2 py-1 text-[11px] font-body" onPointerDown={(event) => event.stopPropagation()}>
              <button
                type="button"
                onClick={() => {
                  const enabling = !gridMapFogEnabled;
                  const seeded = enabling && gridMapDynamicVision && gridMapFogExploration
                    ? seedExploredForTokens(tokens, walls, playerExplored)
                    : playerExplored;
                  setPlayerExplored(seeded);
                  updateWidgetData(widget.id, {
                    gridMapFogEnabled: enabling,
                    ...(enabling ? { gridMapPlayerExplored: seeded } : {}),
                  });
                }}
                className={`rounded-button border px-2 py-0.5 font-semibold ${gridMapFogEnabled ? 'border-theme-accent bg-theme-accent text-theme-paper' : 'border-theme-border bg-theme-background text-theme-ink'}`}
              >
                {gridMapFogEnabled ? 'Fog: On' : 'Fog: Off'}
              </button>
              <button
                type="button"
                onClick={() => updateWidgetData(widget.id, { gridMapDynamicVision: !gridMapDynamicVision })}
                title="Automatically reveal fog around tokens based on walls and vision range"
                className={`rounded-button border px-2 py-0.5 font-semibold ${gridMapDynamicVision ? 'border-theme-accent bg-theme-accent/20 text-theme-ink' : 'border-theme-border bg-theme-background text-theme-muted'}`}
              >
                {gridMapDynamicVision ? 'Vision: Auto' : 'Vision: Manual'}
              </button>
              <button
                type="button"
                onClick={() => setFogAction('reveal')}
                className={`rounded-button border px-2 py-0.5 font-semibold ${fogAction === 'reveal' ? 'border-green-600 bg-green-600 text-white' : 'border-theme-border bg-theme-background text-theme-ink'}`}
              >
                Reveal
              </button>
              <button
                type="button"
                onClick={() => setFogAction('hide')}
                className={`rounded-button border px-2 py-0.5 font-semibold ${fogAction === 'hide' ? 'border-amber-600 bg-amber-600 text-white' : 'border-theme-border bg-theme-background text-theme-ink'}`}
              >
                Hide
              </button>
              <button
                type="button"
                onClick={() => setFogShape(fogShape === 'box' ? 'brush' : 'box')}
                className="rounded-button border border-theme-border bg-theme-background px-2 py-0.5 font-semibold text-theme-ink"
              >
                {fogShape === 'box' ? 'Box' : `Brush (${fogBrushRadius * 2 + 1}×${fogBrushRadius * 2 + 1})`}
              </button>
              {fogShape === 'brush' && (
                <button
                  type="button"
                  onClick={() => setFogBrushRadius((r) => (r + 1) % 3)}
                  className="rounded-button border border-theme-border bg-theme-background px-1.5 py-0.5 text-theme-ink"
                  title="Cycle brush size"
                >
                  Size
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const nextExplored = {};
                  setFogCells([]);
                  setPlayerExplored(nextExplored);
                  updateWidgetData(widget.id, {
                    gridMapFogEnabled: true,
                    gridMapFogDefaultHidden: true,
                    gridMapFogCells: [],
                    gridMapPlayerExplored: nextExplored,
                  });
                }}
                className="rounded-button border border-theme-border px-2 py-0.5 text-theme-ink hover:bg-theme-background"
              >
                Reset Fog
              </button>
              <button
                type="button"
                onClick={() => {
                  setFogCells([]);
                  updateWidgetData(widget.id, { gridMapFogEnabled: true, gridMapFogDefaultHidden: false, gridMapFogCells: [] });
                }}
                className="rounded-button border border-theme-border px-2 py-0.5 text-theme-ink hover:bg-theme-background"
              >
                Reveal All
              </button>
              {isGmOrSolo && (
                <label className="flex items-center gap-1 text-[11px] text-theme-muted">
                  <Eye className="h-3 w-3 shrink-0" />
                  <select
                    aria-label="Inspect fog as player"
                    value={gmInspectView}
                    onChange={(event) => setGmInspectView(event.target.value)}
                    className="max-w-[140px] rounded-button border border-theme-border bg-theme-background px-1.5 py-0.5 text-[11px] font-semibold text-theme-ink"
                  >
                    <option value="gm">GM Overview</option>
                    <option value="none">Player (No token)</option>
                    {inspectViewOptions.some((o) => o.group === 'Players') && (
                      <optgroup label="Players">
                        {inspectViewOptions.filter((o) => o.group === 'Players').map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </optgroup>
                    )}
                    {inspectViewOptions.some((o) => o.group === 'Tokens') && (
                      <optgroup label="Tokens">
                        {inspectViewOptions.filter((o) => o.group === 'Tokens').map((opt) => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>
              )}
            </div>
          )}

          {tool === 'calibrate' && canEditGmLayers && gridMapBackgroundImage && (
            <div className="flex flex-wrap items-center justify-center gap-1.5 rounded-button border border-amber-500 bg-theme-paper/95 px-2 py-1 text-[11px] font-body" onPointerDown={(event) => event.stopPropagation()}>
              <span className="font-semibold text-theme-ink">Align box over</span>
              {[1, 3, 5].map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => setCalibrationCells(count)}
                  className={`rounded-button border px-1.5 py-0.5 font-semibold ${calibrationCells === count ? 'border-amber-500 bg-amber-500 text-white' : 'border-theme-border bg-theme-background text-theme-ink'}`}
                >
                  {count}×{count}
                </button>
              ))}
              <span className="text-theme-muted">map squares, then</span>
              <button
                type="button"
                onClick={applyCalibration}
                className="rounded-button bg-theme-accent px-2 py-0.5 font-semibold text-theme-paper hover:bg-theme-accent-hover"
              >
                Apply
              </button>
              <button
                type="button"
                onClick={() => setTool('select')}
                className="rounded-button border border-theme-border px-2 py-0.5 text-theme-ink hover:bg-theme-background"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      <div ref={canvasShellRef} className="relative min-h-0 flex-1 overflow-hidden rounded-theme border border-theme-border bg-theme-paper mx-1 mb-1">
        <canvas
          ref={canvasRef}
          data-camera-pan-ignore={canInteract ? 'true' : undefined}
          tabIndex={canInteract ? 0 : -1}
          aria-label={`Grid map with ${tokens.length} token${tokens.length === 1 ? '' : 's'} and ${walls.length} wall${walls.length === 1 ? '' : 's'}${measurementDistanceLabel ? `, measuring ${measurementDistanceLabel}` : ''}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={cancelPointerGesture}
          onPointerLeave={() => {
            if (!tokenDrag && !wallDraft) {
              setHoveredTokenId(null);
              setHoveredDoorId(null);
              setPlacementHoverCell(null);
            }
          }}
          onContextMenu={(event) => event.preventDefault()}
          onDoubleClick={(event) => {
            if (!canInteract || isGuestSpectator || tool !== 'select') return;
            const token = findTokenAtPoint(screenToWorld(getCanvasPoint(event)));
            if (token) {
              setSelectedTokenId(token.id);
              openEditDialog(token.id);
            }
          }}
          onKeyDown={handleCanvasKeyDown}
          className={`block touch-none outline-none focus-visible:ring-2 focus-visible:ring-theme-accent focus-visible:ring-inset ${
            !canInteract
              ? 'cursor-default'
              : pendingTokenPlacement && canEditGmLayers
                ? 'cursor-crosshair'
                : tool === 'pan' || panDrag
                  ? 'cursor-grab active:cursor-grabbing'
                  : tool === 'select'
                    ? hoveredTokenId
                      ? 'cursor-grab active:cursor-grabbing'
                      : hoveredDoorId
                        ? 'cursor-pointer'
                        : 'cursor-default'
                    : 'cursor-crosshair'
          }`}
        />

        {canInteract && pendingTokenPlacement && canEditGmLayers && (
          <div
            className="absolute left-1/2 top-2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-button border border-theme-accent bg-theme-accent px-2.5 py-1 text-[11px] font-body font-semibold text-theme-paper shadow-theme"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <span>Click a cell to place {pendingTokenPlacement.name}</span>
            <button
              type="button"
              onClick={() => setPendingTokenPlacement(null)}
              className="rounded bg-black/20 px-1.5 py-0.5 text-[10px] font-bold hover:bg-black/35"
            >
              Cancel
            </button>
          </div>
        )}

        {canInteract && isGmOrSolo && gridMapFogEnabled && (
          <div
            className={`absolute left-2 top-2 z-10 flex items-center gap-1.5 rounded-button border px-2 py-1 text-[11px] font-body shadow-theme backdrop-blur-sm ${
              gmInspectView !== 'gm'
                ? 'border-amber-500 bg-amber-500/90 text-slate-950 font-semibold'
                : 'border-theme-border bg-theme-paper/95 text-theme-ink'
            }`}
            onPointerDown={(event) => event.stopPropagation()}
          >
            {gmInspectView !== 'gm' ? <EyeOff className="h-3.5 w-3.5 shrink-0" /> : <Eye className="h-3.5 w-3.5 shrink-0 text-theme-muted" />}
            <select
              aria-label="Map view perspective"
              value={gmInspectView}
              onChange={(event) => setGmInspectView(event.target.value)}
              className="max-w-[150px] bg-transparent text-[11px] font-semibold focus:outline-none"
            >
              <option value="gm" className="bg-theme-paper text-theme-ink">GM Overview</option>
              <option value="none" className="bg-theme-paper text-theme-ink">Player (No token)</option>
              {inspectViewOptions.some((o) => o.group === 'Players') && (
                <optgroup label="Players" className="bg-theme-paper text-theme-ink">
                  {inspectViewOptions.filter((o) => o.group === 'Players').map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </optgroup>
              )}
              {inspectViewOptions.some((o) => o.group === 'Tokens') && (
                <optgroup label="Tokens" className="bg-theme-paper text-theme-ink">
                  {inspectViewOptions.filter((o) => o.group === 'Tokens').map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </optgroup>
              )}
            </select>
            {gmInspectView !== 'gm' && (
              <button
                type="button"
                onClick={() => setGmInspectView('gm')}
                className="rounded bg-slate-950/20 px-1.5 py-0.5 text-[10px] font-bold hover:bg-slate-950/30"
              >
                GM
              </button>
            )}
          </div>
        )}

        {canInteract && (
          <div className="absolute bottom-2 right-2 z-10 flex h-8 items-center overflow-hidden rounded-button border border-theme-border bg-theme-paper/95 shadow-theme backdrop-blur-sm" onPointerDown={(event) => event.stopPropagation()}>
            <Tooltip content={viewLocked ? 'Unlock map view (allow pan & zoom)' : 'Lock map view (disable pan & zoom)'}>
              <button
                type="button"
                aria-label={viewLocked ? 'Unlock map view' : 'Lock map view'}
                aria-pressed={viewLocked}
                onClick={toggleViewLock}
                className={`flex h-8 w-8 items-center justify-center border-r border-theme-border transition-colors ${
                  viewLocked
                    ? 'bg-theme-accent text-theme-paper hover:bg-theme-accent-hover'
                    : 'text-theme-ink hover:bg-theme-background'
                }`}
              >
                {viewLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              </button>
            </Tooltip>
            <Tooltip content="Zoom out">
              <button type="button" aria-label="Zoom map out" disabled={viewLocked} onClick={() => zoomBy(1 / 1.2)} className="flex h-8 w-8 items-center justify-center text-theme-ink hover:bg-theme-background disabled:cursor-not-allowed disabled:opacity-40">
                <MinusIcon className="h-4 w-4" />
              </button>
            </Tooltip>
            <button type="button" aria-label="Reset map view" disabled={viewLocked} onClick={resetView} className="flex h-8 min-w-12 items-center justify-center gap-1 border-x border-theme-border px-1.5 text-[10px] font-semibold tabular-nums text-theme-ink hover:bg-theme-background disabled:cursor-not-allowed disabled:opacity-40">
              <ResetIcon className="h-3.5 w-3.5" />
              {Math.round(mapZoom * 100)}%
            </button>
            <Tooltip content="Zoom in">
              <button type="button" aria-label="Zoom map in" disabled={viewLocked} onClick={() => zoomBy(1.2)} className="flex h-8 w-8 items-center justify-center text-theme-ink hover:bg-theme-background disabled:cursor-not-allowed disabled:opacity-40">
                <PlusIcon className="h-4 w-4" />
              </button>
            </Tooltip>
          </div>
        )}

        {canInteract && !isGuestSpectator && selectedTokenId && (() => {
          const selectedToken = resolvedTokens.find((t) => t.id === selectedTokenId);
          if (!selectedToken) return null;
          return (
            <div
              className="absolute bottom-2 left-2 z-10 flex items-center gap-1 rounded-button border border-theme-border bg-theme-paper/95 px-2 py-1 text-[11px] font-body text-theme-ink shadow-theme backdrop-blur-sm"
              onPointerDown={(event) => event.stopPropagation()}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: selectedToken.color }} aria-hidden="true" />
              <span className="max-w-[110px] truncate font-bold">{selectedToken.name}</span>
              <span className="mx-0.5 h-4 w-px bg-theme-border/60" aria-hidden="true" />
              <button
                type="button"
                aria-label="Edit selected token"
                onClick={() => openEditDialog(selectedTokenId)}
                className="flex items-center gap-1 rounded-button px-1.5 py-0.5 font-semibold text-theme-ink hover:bg-theme-accent hover:text-theme-paper transition-colors"
              >
                <PencilIcon className="h-3 w-3" />
                <span>Edit</span>
              </button>
              {initiativeTrackerWidget && canEditGmLayers && (
                <button
                  type="button"
                  aria-label="Add selected token to Initiative Tracker"
                  onClick={() => addTokenToInitiative(selectedToken)}
                  className="flex items-center gap-1 rounded-button px-1.5 py-0.5 font-semibold text-theme-ink hover:bg-theme-accent hover:text-theme-paper transition-colors"
                >
                  <Swords className="h-3 w-3" />
                  <span>Initiative</span>
                </button>
              )}
            </div>
          );
        })()}

        {tokenDialog && (
          <GridMapTokenDialog
            key={tokenDialog.mode === 'edit' ? tokenDialog.tokenId : 'add'}
            mode={tokenDialog.mode}
            token={tokenDialog.mode === 'edit'
              ? tokens.find((token) => token.id === tokenDialog.tokenId) || { name: '', color: gridMapDefaultTokenColor }
              : { name: '', color: gridMapDefaultTokenColor, size: 'medium' }}
            gridType={gridMapGridType}
            defaultVisionRadius={gridMapDefaultVisionRadius}
            cellDistance={gridMapCellDistance}
            distanceUnit={gridMapDistanceUnit}
            partyMembers={partyMembers}
            initiativeNames={initiativeSummary.allNames}
            healthBars={healthBars}
            canEditGmOptions={canEditGmLayers}
            onAddToInitiative={initiativeTrackerWidget && canEditGmLayers ? (draft) => addTokenToInitiative(draft) : undefined}
            onSave={saveTokenDialog}
            onDelete={tokenDialog.mode === 'edit' ? deleteDialogToken : undefined}
            onCancel={() => setTokenDialog(null)}
          />
        )}

        {confirmOpenDoorId && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/50 p-3" onPointerDown={(event) => event.stopPropagation()}>
            <div role="alertdialog" aria-modal="true" aria-labelledby={`grid-map-open-door-title-${widget.id}`} className="w-full max-w-60 rounded-theme border border-theme-border bg-theme-paper p-3 text-center shadow-theme">
              <div className="mx-auto mb-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-amber-500/20 text-amber-500">
                <DoorOpen className="h-4 w-4" />
              </div>
              <h3 id={`grid-map-open-door-title-${widget.id}`} className="font-heading text-sm font-bold text-theme-ink">Open this door?</h3>
              <p className="mt-1 text-xs text-theme-muted">Opening the door will reveal line of sight through it.</p>
              <div className="mt-3 flex justify-center gap-2">
                <button type="button" onClick={() => setConfirmOpenDoorId(null)} className="px-3 py-1.5 text-xs rounded-button border border-theme-border text-theme-ink hover:bg-theme-background">Cancel</button>
                <button
                  type="button"
                  onClick={() => {
                    setDoorOpen(confirmOpenDoorId, true);
                    setConfirmOpenDoorId(null);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-button bg-theme-accent text-theme-paper hover:bg-theme-accent-hover"
                >
                  Open door
                </button>
              </div>
            </div>
          </div>
        )}

        {showClearConfirm && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/50 p-3" onPointerDown={(event) => event.stopPropagation()}>
            <div role="alertdialog" aria-modal="true" aria-labelledby={`grid-map-clear-title-${widget.id}`} className="w-full max-w-56 rounded-theme border border-theme-border bg-theme-paper p-3 text-center shadow-theme">
              <h3 id={`grid-map-clear-title-${widget.id}`} className="font-heading text-sm font-bold text-theme-ink">Clear the map?</h3>
              <p className="mt-1 text-xs text-theme-muted">All tokens and walls will be removed.</p>
              <div className="mt-3 flex justify-center gap-2">
                <button type="button" onClick={() => setShowClearConfirm(false)} className="px-3 py-1.5 text-xs rounded-button border border-theme-border text-theme-ink hover:bg-theme-background">Cancel</button>
                <button type="button" onClick={clearScene} className="px-3 py-1.5 text-xs rounded-button bg-red-500 text-white hover:bg-red-600">Clear</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
