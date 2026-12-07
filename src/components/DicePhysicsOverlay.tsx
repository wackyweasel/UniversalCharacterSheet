import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type DiceBox from '@3d-dice/dice-box-threejs';
import { IMAGE_TEXTURES } from '../store/useThemeStore';
import { useDiceSettingsStore } from '../store/useDiceSettingsStore';
import { isExtraDiceShapeSupported } from '../utils/extraDiceShapes';
import { getVirtualDie, isNativePhysicalDie, repeatLabels } from '../utils/virtualDice';
import { cloneDieDefinition, installCoinResultFix, installExtraDiceShapes } from './diceBoxShapes';
import { formatFaceText, getIconFaceName, hasIconFace } from '../utils/diceFaces';
import { gameIconToImageDataUrl, loadGameIcons } from '../utils/gameIcons';

export interface PhysicalDieRequest {
  faces: number;
  labels?: string[];
  notation?: 'd100';
}

export interface DiceRenderTheme {
  diceColor: string;
  textColor: string;
  textureKey: string;
  textureOpacity: number;
}

interface PhysicalDiceRollOptions {
  force3D?: boolean;
  theme?: DiceRenderTheme;
}

interface QueuedPhysicsRoll {
  id: number;
  dice: PhysicalDieRequest[];
  theme?: DiceRenderTheme;
  resolve: (values: number[] | null) => void;
}

const queuedRolls: QueuedPhysicsRoll[] = [];
const subscribers = new Set<() => void>();
let nextRollId = 1;
let nextCustomDieTypeId = 1;
const customDieTypes = new Map<string, string>();
const diceTextureCache = new Map<string, Promise<HTMLCanvasElement | null>>();
const DICE_TEXTURE_SIZE = 512;
const DICE_TEXTURE_ZOOM = 5;

export const isPhysicalDieSupported = (faces: number): boolean => (
  Number.isInteger(faces) && (isNativePhysicalDie(faces) || getVirtualDie(faces) !== null)
);

const isPhysicalRequestSupported = (die: PhysicalDieRequest): boolean => (
  die.notation === 'd100'
    ? die.faces === 100 && !die.labels
    : isPhysicalDieSupported(die.faces)
);

const emitQueueChange = () => {
  subscribers.forEach((subscriber) => subscriber());
};

const subscribeToQueue = (subscriber: () => void) => {
  subscribers.add(subscriber);
  return () => subscribers.delete(subscriber);
};

const getCurrentRoll = () => queuedRolls[0] ?? null;

export const rollPhysicalDice = (
  dice: PhysicalDieRequest[],
  options: PhysicalDiceRollOptions = {},
): Promise<number[] | null> => {
  if (
    (!options.force3D && !useDiceSettingsStore.getState().threeDDiceEnabled)
    || dice.length === 0
    || dice.some((die) => !isPhysicalRequestSupported(die))
  ) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    queuedRolls.push({
      id: nextRollId,
      dice: dice.map((die) => ({ ...die })),
      theme: options.theme ? { ...options.theme } : undefined,
      resolve,
    });
    nextRollId += 1;
    emitQueueChange();
  });
};

const completeRoll = (id: number, values: number[] | null) => {
  const activeRoll = queuedRolls[0];
  if (!activeRoll || activeRoll.id !== id) return;

  queuedRolls.shift();
  activeRoll.resolve(values);
  emitQueueChange();
};

const wait = (milliseconds: number) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));

const getDiceTexture = (textureKey: string, opacity: number): Promise<HTMLCanvasElement | null> => {
  const source = IMAGE_TEXTURES[textureKey];
  if (!source || opacity <= 0) return Promise.resolve(null);

  const cacheKey = `${source}:${opacity}`;
  const cachedTexture = diceTextureCache.get(cacheKey);
  if (cachedTexture) return cachedTexture;

  const texturePromise = new Promise<HTMLCanvasElement | null>((resolve) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = DICE_TEXTURE_SIZE;
      canvas.height = DICE_TEXTURE_SIZE;
      const context = canvas.getContext('2d');
      if (!context) {
        resolve(null);
        return;
      }

      const cropSize = Math.min(image.naturalWidth, image.naturalHeight) / DICE_TEXTURE_ZOOM;
      const sourceX = (image.naturalWidth - cropSize) / 2;
      const sourceY = (image.naturalHeight - cropSize) / 2;
      context.filter = 'contrast(1.75) saturate(1.15)';
      context.globalAlpha = opacity;
      context.drawImage(
        image,
        sourceX,
        sourceY,
        cropSize,
        cropSize,
        0,
        0,
        canvas.width,
        canvas.height
      );
      resolve(canvas);
    };
    image.onerror = () => resolve(null);
    image.src = source;
  });

  diceTextureCache.set(cacheKey, texturePromise);
  return texturePromise;
};

export const applyDiceTheme = async (diceBox: DiceBox, theme?: DiceRenderTheme) => {
  const styles = getComputedStyle(document.documentElement);
  const configuredOpacity = Number.parseFloat(styles.getPropertyValue('--dice-texture-opacity'));
  const rootTheme: DiceRenderTheme = {
    diceColor: styles.getPropertyValue('--dice-color').trim() || '#ffffff',
    textColor: styles.getPropertyValue('--dice-text-color').trim() || '#000000',
    textureKey: styles.getPropertyValue('--dice-texture-key').trim() || 'none',
    textureOpacity: Number.isFinite(configuredOpacity)
      ? Math.min(1, Math.max(0, configuredOpacity))
      : 0.25,
  };
  const { diceColor, textColor, textureKey, textureOpacity } = theme ?? rootTheme;
  const textureCanvas = await getDiceTexture(textureKey, textureOpacity);

  const colorSet = {
    foreground: textColor,
    background: diceColor,
    outline: 'none',
    edge: diceColor,
    texture: {
      name: textureCanvas ? `ucs-${textureKey}-${textureOpacity}` : 'none',
      composite: 'source-over',
      texture: textureCanvas,
      bump: textureCanvas,
      material: 'none',
    },
  };
  diceBox.DiceFactory.applyColorSet(colorSet);
  return colorSet;
};

const IMAGE_LABEL_PATTERN = /\.(png|jpg|gif|webp)$/i;

/**
 * Icon faces become images, which the dice library loads from any label that ends in an image extension (the fragment
 * is ignored by data URLs). A face mixing an icon with other values has no room for a picture, so it names its icons.
 */
const resolveIconLabels = async (labels: string[], color: string): Promise<string[]> => {
  if (!labels.some(hasIconFace)) return labels;
  await loadGameIcons();
  return labels.map((label) => {
    const name = getIconFaceName(label);
    // Padding keeps the icon clear of the edges, since the image fills the whole face.
    const url = name ? gameIconToImageDataUrl(name, color, 96) : undefined;
    return url ? `${url}#icon.png` : formatFaceText(label);
  });
};

const getDieType = async (diceBox: DiceBox, die: PhysicalDieRequest) => {
  if (die.notation) return die.notation;
  if (!die.labels) return `d${die.faces}`;

  const signature = `${die.faces}:${die.labels.join('\u001f')}`;
  const existingType = customDieTypes.get(signature);
  if (existingType) return existingType;

  const standardType = `d${die.faces}`;
  const standardDefinition = diceBox.DiceFactory.get(standardType);
  if (!standardDefinition) return standardType;

  const customType = `ucsdie${nextCustomDieTypeId}`;
  nextCustomDieTypeId += 1;

  const customDefinition = isExtraDiceShapeSupported(die.faces)
    ? cloneDieDefinition(standardDefinition)
    : new standardDefinition.constructor(standardType);
  customDefinition.type = customType;
  customDefinition.font = '"Trebuchet MS", "Segoe UI Emoji", "Segoe UI Symbol", sans-serif';
  customDefinition.labels = [];
  customDefinition.setLabels(die.labels);
  // Image labels are registered once they have all loaded.
  if (die.labels.some((label) => IMAGE_LABEL_PATTERN.test(label))) {
    for (let attempt = 0; attempt < 100 && customDefinition.labels.length === 0; attempt += 1) await wait(20);
  }
  customDefinition.setValues(1, die.faces);
  diceBox.DiceFactory.constructor.dice[customType] = customDefinition;
  customDieTypes.set(signature, customType);

  return customType;
};

export default function DicePhysicsOverlay() {
  const activeRoll = useSyncExternalStore(subscribeToQueue, getCurrentRoll, getCurrentRoll);
  const diceBoxPromiseRef = useRef<Promise<DiceBox> | null>(null);

  useEffect(() => {
    if (!activeRoll) return;

    let cancelled = false;

    const getDiceBox = () => {
      if (!diceBoxPromiseRef.current) {
        diceBoxPromiseRef.current = import('@3d-dice/dice-box-threejs').then(async ({ default: DiceBoxClass }) => {
          const diceBox = new DiceBoxClass('#dice-physics-stage', {
            shadows: true,
            sounds: false,
            theme_colorset: 'white',
            theme_material: 'plastic',
            theme_texture: '',
            light_intensity: 0.85,
            strength: 1.15,
          });
          await diceBox.initialize();
          installExtraDiceShapes(diceBox);
          installCoinResultFix(diceBox);
          return diceBox;
        });
      }

      return diceBoxPromiseRef.current;
    };

    const runRoll = async () => {
      try {
        const diceBox = await getDiceBox();
        if (cancelled) return;

        window.dispatchEvent(new Event('resize'));
        await new Promise((resolve) => window.requestAnimationFrame(resolve));
        if (cancelled) return;

        const colorSet = await applyDiceTheme(diceBox, activeRoll.theme);
        if (cancelled) return;

        const virtualDice = activeRoll.dice.map((die) => (die.notation ? null : getVirtualDie(die.faces)));
        const physicalDice = await Promise.all(activeRoll.dice.map(async (die, index): Promise<PhysicalDieRequest> => {
          const virtualDie = virtualDice[index];
          const labels = die.labels ? await resolveIconLabels(die.labels, colorSet.foreground) : undefined;
          if (!virtualDie) return { ...die, labels };
          const faceLabels = labels ?? Array.from({ length: die.faces }, (_, face) => String(face + 1));
          return { faces: virtualDie.physicalFaces, labels: repeatLabels(faceLabels, virtualDie.repeat) };
        }));
        if (cancelled) return;

        const dieTypes: string[] = [];
        for (const die of physicalDice) dieTypes.push(await getDieType(diceBox, die));
        if (cancelled) return;
        const notation = dieTypes.map((type) => `1${type}`).join('+');
        const results = await diceBox.roll(notation);
        if (cancelled) return;

        const rolledValues = results.sets.flatMap((set) => set.rolls.map((roll) => roll.value));
        const valuesAreValid = rolledValues.length === physicalDice.length && rolledValues.every((value, index) => {
          const die = physicalDice[index];
          return die.notation === 'd100'
            ? Number.isInteger(value) && value >= 10 && value <= 100 && value % 10 === 0
            : Number.isInteger(value) && value >= 1 && value <= die.faces;
        });
        const values = rolledValues.map((value, index) => virtualDice[index]?.valueOf(value) ?? value);

        await wait(1200);
        if (cancelled) return;

        diceBox.clearDice();
        completeRoll(activeRoll.id, valuesAreValid ? values : null);
      } catch (error) {
        console.warn('3D dice simulation unavailable; using standard dice results.', error);
        completeRoll(activeRoll.id, null);
      }
    };

    void runRoll();

    return () => {
      cancelled = true;
    };
  }, [activeRoll]);

  return createPortal(
    <div
      className={`dice-physics-overlay${activeRoll ? ' dice-physics-overlay--active' : ''}`}
      aria-hidden={!activeRoll}
    >
      <div id="dice-physics-stage" className="dice-physics-stage" />
      <div className="dice-physics-table-edge" />
      {activeRoll && <span className="sr-only" role="status">Rolling dice</span>}
    </div>,
    document.body
  );
}