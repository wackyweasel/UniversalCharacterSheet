import { create } from 'zustand';

// Import texture images
import paperTexture from '../textures/paper.jpg';
import crumpledPaperTexture from '../textures/paper_2.jpg';
import graphPaperTexture from '../textures/paper_3.jpg';
import woodTexture from '../textures/wood.jpg';
import arcsTexture from '../textures/arcs.jpg';
import circuitBoardTexture from '../textures/circuit_board.jpg';
import clothTexture from '../textures/cloth.jpg';
import fireTexture from '../textures/fire.jpg';
import fogTexture from '../textures/fog.jpg';
import gearsTexture from '../textures/gears.jpg';
import glyphsTexture from '../textures/glyphs.jpg';
import leafTexture from '../textures/leaf.jpg';
import leatherTexture from '../textures/leather.jpg';
import metalTexture from '../textures/metal.jpg';
import smokeTexture from '../textures/smoke.jpg';
import snowTexture from '../textures/snow.jpg';
import soilTexture from '../textures/soil.jpg';
import solarTexture from '../textures/solar.jpg';
import starsTexture from '../textures/stars.jpg';
import stoneTexture from '../textures/stone.jpg';
import techTexture from '../textures/tech.jpg';
import waterTexture from '../textures/water.jpg';
import wavesTexture from '../textures/waves.jpg';

export type ThemeId = 
  | 'default'
  | 'pen-and-paper'
  | 'medieval'
  | 'dark-medieval'
  | 'scifi'
  | 'classic-dark'
  | 'modern-dark'
  | 'high-magic'
  | 'holy-light'
  | 'necrotic'
  | 'modern'
  | 'steampunk'
  | 'cyberpunk'
  | 'nature';

// Textures for card backgrounds (legacy - kept for compatibility)
export const TEXTURES: Record<string, string> = {
  none: 'none',
  paper: `url(${paperTexture})`,
  crumpledPaper: `url(${crumpledPaperTexture})`,
  graphPaper: `url(${graphPaperTexture})`,
  wood: `url(${woodTexture})`,
  arcs: `url(${arcsTexture})`,
  circuitBoard: `url(${circuitBoardTexture})`,
  cloth: `url(${clothTexture})`,
  fire: `url(${fireTexture})`,
  fog: `url(${fogTexture})`,
  gears: `url(${gearsTexture})`,
  glyphs: `url(${glyphsTexture})`,
  leaf: `url(${leafTexture})`,
  leather: `url(${leatherTexture})`,
  metal: `url(${metalTexture})`,
  smoke: `url(${smokeTexture})`,
  snow: `url(${snowTexture})`,
  soil: `url(${soilTexture})`,
  solar: `url(${solarTexture})`,
  stars: `url(${starsTexture})`,
  stone: `url(${stoneTexture})`,
  tech: `url(${techTexture})`,
  water: `url(${waterTexture})`,
  waves: `url(${wavesTexture})`,
};

// Image-based textures map (exported for components that need to render overlays)
export const IMAGE_TEXTURES: Record<string, string> = {
  paper: paperTexture,
  crumpledPaper: crumpledPaperTexture,
  graphPaper: graphPaperTexture,
  wood: woodTexture,
  arcs: arcsTexture,
  circuitBoard: circuitBoardTexture,
  cloth: clothTexture,
  fire: fireTexture,
  fog: fogTexture,
  gears: gearsTexture,
  glyphs: glyphsTexture,
  leaf: leafTexture,
  leather: leatherTexture,
  metal: metalTexture,
  smoke: smokeTexture,
  snow: snowTexture,
  soil: soilTexture,
  solar: solarTexture,
  stars: starsTexture,
  stone: stoneTexture,
  tech: techTexture,
  water: waterTexture,
  waves: wavesTexture,
};

// Helper to check if a texture is image-based
export function isImageTexture(textureKey: string): boolean {
  return textureKey in IMAGE_TEXTURES;
}

// Helper to get a built-in theme by ID
export function getBuiltInTheme(themeId: string): Theme | undefined {
  return THEMES.find(t => t.id === themeId);
}

// Available texture options for custom themes
export const TEXTURE_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'paper', label: 'Paper' },
  { value: 'crumpledPaper', label: 'Crumpled Paper' },
  { value: 'graphPaper', label: 'Graph Paper' },
  { value: 'wood', label: 'Wood' },
  { value: 'leather', label: 'Leather' },
  { value: 'cloth', label: 'Cloth' },
  { value: 'stone', label: 'Stone' },
  { value: 'metal', label: 'Metal' },
  { value: 'soil', label: 'Soil' },
  { value: 'leaf', label: 'Leaf' },
  { value: 'water', label: 'Water' },
  { value: 'waves', label: 'Waves' },
  { value: 'snow', label: 'Snow' },
  { value: 'fog', label: 'Fog' },
  { value: 'fire', label: 'Fire' },
  { value: 'smoke', label: 'Smoke' },
  { value: 'stars', label: 'Stars' },
  { value: 'solar', label: 'Solar' },
  { value: 'tech', label: 'Technology' },
  { value: 'circuitBoard', label: 'Circuit Board' },
  { value: 'gears', label: 'Gears' },
  { value: 'arcs', label: 'Arcs' },
  { value: 'glyphs', label: 'Glyphs' },
];

// Available shadow style options for custom themes
export const SHADOW_STYLE_OPTIONS = [
  { value: 'hard', label: 'Hard Offset' },
  { value: 'soft', label: 'Soft Drop' },
  { value: 'glow', label: 'Glow' },
  { value: 'inset', label: 'Inset' },
  { value: 'layered', label: 'Layered' },
  { value: 'none', label: 'None' },
];

// Available border style options
export const BORDER_STYLE_OPTIONS = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
  { value: 'double', label: 'Double' },
];

// Helper to get texture CSS from texture key
// For image textures, this returns 'none' - they should be rendered via overlay elements
export function getTextureCSS(textureKey: string, _customColor?: string, _opacity: number = 0.15): string {
  if (textureKey === 'none' || !textureKey) return 'none';
  
  // All textures are now image-based and need to be rendered via overlay elements
  // Return 'none' here - components should check isImageTexture and render overlay
  if (isImageTexture(textureKey)) {
    return 'none';
  }
  
  // Fall back to predefined textures (for legacy compatibility)
  return TEXTURES[textureKey as keyof typeof TEXTURES] || TEXTURES.none;
}

// Helper to compute shadow style CSS from preset name
export function getShadowStyleCSS(preset: string, glowColor: string = 'transparent'): string {
  switch (preset) {
    case 'hard':
      return '4px 4px 0 0 var(--color-shadow)';
    case 'soft':
      return '0 4px 12px var(--color-shadow)';
    case 'glow':
      return `0 0 12px ${glowColor}, 0 0 24px var(--color-shadow)`;
    case 'inset':
      return 'inset 0 2px 8px var(--color-shadow)';
    case 'layered':
      return '2px 2px 0 var(--color-border), 4px 4px 8px var(--color-shadow)';
    case 'none':
      return 'none';
    default:
      return '4px 4px 0 0 var(--color-shadow)';
  }
}

export interface Theme {
  id: ThemeId;
  name: string;
  icon: string;
  description: string;
  colors: {
    background: string;
    paper: string;
    ink: string;
    accent: string;
    accentHover: string;
    border: string;
    shadow: string;
    muted: string;
    glow: string;
  };
  fonts: {
    heading: string;
    body: string;
  };
  borderRadius: string;
  buttonRadius: string;
  borderWidth: string;
  shadowStyle: string;
  cardTexture: string;
  textureOpacity?: number;
  diceColor?: string;
  diceTextColor?: string;
  diceTexture?: string;
  diceTextureOpacity?: number;
  borderStyle: string;
  /** Text color on surfaces that use the canvas color. Only needed when ink would not stand out on a canvas that differs a lot from the cards. */
  canvasInk?: string;
  canvasMuted?: string;
}

/** Sets or clears the text colors used on canvas-colored surfaces; unset ones follow the regular ink and muted colors. */
export function applyCanvasInk(canvasInk?: string, canvasMuted?: string) {
  const root = document.documentElement;
  if (canvasInk) root.style.setProperty('--color-ink-on-bg', canvasInk);
  else root.style.removeProperty('--color-ink-on-bg');
  if (canvasMuted) root.style.setProperty('--color-muted-on-bg', canvasMuted);
  else root.style.removeProperty('--color-muted-on-bg');
}

export const THEMES: Theme[] = [
  {
    id: 'default',
    name: 'Classic',
    icon: '📋',
    description: 'Clean black & white with hard shadows',
    colors: {
      background: '#e5e7eb',
      paper: '#ffffff',
      ink: '#000000',
      accent: '#000000',
      accentHover: '#374151',
      border: '#000000',
      shadow: '#000000',
      muted: '#6b7280',
      glow: 'transparent',
    },
    fonts: {
      heading: '"Courier New", Courier, monospace',
      body: '"Courier New", Courier, monospace',
    },
    borderRadius: '0px',
    buttonRadius: '0px',
    borderWidth: '2px',
    shadowStyle: '4px 4px 0 0 var(--color-shadow)',
    cardTexture: TEXTURES.none,
    borderStyle: 'solid',
  },
  {
    id: 'pen-and-paper',
    name: 'Pen & Paper',
    icon: '📝',
    description: 'Handwritten style with lined paper feel',
    colors: {
      background: '#e5e0d5',
      paper: '#f3f0e8',
      ink: '#1f3347',
      accent: '#b03a2e',
      accentHover: '#c94a3d',
      border: '#8c8375',
      shadow: '#5e564a4d',
      muted: '#666b70',
      glow: 'transparent',
    },
    fonts: {
      heading: '"Comic Sans MS", "Segoe Print", cursive',
      body: '"Segoe Print", "Comic Sans MS", cursive',
    },
    borderRadius: '2px',
    buttonRadius: '2px',
    borderWidth: '1px',
    shadowStyle: '2px 2px 0 0 var(--color-shadow)',
    cardTexture: 'graphPaper',
    textureOpacity: 1,
    diceColor: '#f8f6f0',
    diceTextColor: '#1f3347',
    borderStyle: 'solid',
  },
  {
    id: 'medieval',
    name: 'Medieval',
    icon: '⚔️',
    description: 'Aged parchment with ornate styling',
    colors: {
      background: '#b49a6c',
      paper: '#e6d6ad',
      ink: '#2b1a0d',
      accent: '#7a1c1c',
      accentHover: '#9b2b2b',
      border: '#4a301c',
      shadow: '#2a180a80',
      muted: '#5e4529',
      glow: 'transparent',
    },
    fonts: {
      heading: '"Palatino Linotype", "Book Antiqua", Palatino, "Times New Roman", serif',
      body: '"Palatino Linotype", "Book Antiqua", Palatino, Georgia, serif',
    },
    borderRadius: '2px',
    buttonRadius: '2px',
    borderWidth: '3px',
    shadowStyle: '0 3px 0 var(--color-shadow), 0 8px 18px var(--color-shadow)',
    cardTexture: 'paper',
    textureOpacity: 0.55,
    diceColor: '#efe1bd',
    diceTextColor: '#6e1717',
    borderStyle: 'double',
  },
  {
    id: 'dark-medieval',
    name: 'Dark Medieval',
    icon: '🏰',
    description: 'Candlelit manuscript with gold leaf on dark leather',
    colors: {
      background: '#160e0c',
      paper: '#2b1a16',
      ink: '#ece0c8',
      accent: '#c9a24a',
      accentHover: '#e3bd62',
      border: '#5e4a28',
      shadow: '#000000a0',
      muted: '#ad9b86',
      glow: 'transparent',
    },
    fonts: {
      heading: '"Palatino Linotype", "Book Antiqua", Palatino, "Times New Roman", serif',
      body: '"Palatino Linotype", "Book Antiqua", Palatino, Georgia, serif',
    },
    borderRadius: '2px',
    buttonRadius: '2px',
    borderWidth: '1px',
    shadowStyle: '0 4px 14px var(--color-shadow)',
    cardTexture: 'stone',
    textureOpacity: 0.12,
    diceColor: '#3b2019',
    diceTextColor: '#e3bd62',
    borderStyle: 'solid',
  },
  {
    id: 'scifi',
    name: 'Sci-Fi',
    icon: '🚀',
    description: 'Tactical console with signal-green accents',
    colors: {
      background: '#071522',
      paper: '#0d2d43',
      ink: '#e1f4ff',
      accent: '#35d2ad',
      accentHover: '#73e8c9',
      border: '#2783a7',
      shadow: '#020a16d9',
      muted: '#8aaed0',
      glow: 'transparent',
    },
    fonts: {
      heading: '"Consolas", "Lucida Console", monospace',
      body: '"Segoe UI", "Tahoma", sans-serif',
    },
    borderRadius: '3px',
    buttonRadius: '3px',
    borderWidth: '1px',
    shadowStyle: '2px 2px 0 var(--color-border), 0 8px 18px var(--color-shadow)',
    cardTexture: 'circuitBoard',
    textureOpacity: 0.09,
    borderStyle: 'solid',
  },
  {
    id: 'classic-dark',
    name: 'Classic Dark',
    icon: '🌑',
    description: 'Traditional dark theme with warm accents',
    colors: {
      background: '#111214',
      paper: '#1d1e21',
      ink: '#efefef',
      accent: '#d4a656',
      accentHover: '#e6bc6e',
      border: '#4b4e55',
      shadow: '#00000099',
      muted: '#9699a0',
      glow: 'transparent',
    },
    fonts: {
      heading: '"Georgia", "Times New Roman", serif',
      body: '"Georgia", "Times New Roman", serif',
    },
    borderRadius: '0px',
    buttonRadius: '0px',
    borderWidth: '1px',
    shadowStyle: '0 6px 20px var(--color-shadow)',
    cardTexture: TEXTURES.none,
    diceColor: '#25262a',
    diceTextColor: '#e6bc6e',
    borderStyle: 'solid',
  },
  {
    id: 'modern-dark',
    name: 'Modern Dark',
    icon: '🌚',
    description: 'Sleek contemporary dark interface',
    colors: {
      background: '#0f172a',
      paper: '#1e293b',
      ink: '#f1f5f9',
      accent: '#3b82f6',
      accentHover: '#2563eb',
      border: '#334155',
      shadow: '#00000060',
      muted: '#94a3b8',
      glow: 'transparent',
    },
    fonts: {
      heading: '"Inter", "Segoe UI", sans-serif',
      body: '"Inter", "Segoe UI", sans-serif',
    },
    borderRadius: '8px',
    buttonRadius: '8px',
    borderWidth: '1px',
    shadowStyle: '0 4px 20px var(--color-shadow)',
    cardTexture: TEXTURES.darkGrain,
    borderStyle: 'solid',
  },
  {
    id: 'high-magic',
    name: 'High Magic',
    icon: '✨',
    description: 'Arcane glyphs and mystical energy',
    colors: {
      background: '#1a0a2e',
      paper: '#2d1b4e',
      ink: '#e8d5ff',
      accent: '#bf7fff',
      accentHover: '#9966cc',
      border: '#bf7fff',
      shadow: '#bf7fff14',
      muted: '#9b8ab8',
      glow: '#bf7fff33',
    },
    fonts: {
      heading: '"Cinzel", "Times New Roman", serif',
      body: '"Crimson Text", "Georgia", serif',
    },
    borderRadius: '8px',
    buttonRadius: '8px',
    borderWidth: '2px',
    shadowStyle: '0 0 6px var(--color-glow), 0 0 12px var(--color-shadow)',
    cardTexture: 'arcs',
    textureOpacity: 0.15,
    borderStyle: 'solid',
  },
  {
    id: 'holy-light',
    name: 'Holy Light',
    icon: '🌟',
    description: 'Radiant golden-yellow light against dark cathedral stone',
    colors: {
      background: '#272c38',
      paper: '#ffef9c',
      ink: '#1e2028',
      accent: '#c97808',
      accentHover: '#e08b12',
      border: '#d49a16',
      shadow: '#0d101880',
      muted: '#5e5538',
      glow: '#fff6bfa6',
    },
    canvasInk: '#fff7d6',
    canvasMuted: '#c8c0a8',
    fonts: {
      heading: '"Palatino Linotype", "Book Antiqua", Palatino, "Times New Roman", serif',
      body: '"Palatino Linotype", "Book Antiqua", Palatino, Georgia, serif',
    },
    borderRadius: '6px',
    buttonRadius: '4px',
    borderWidth: '2px',
    shadowStyle: '0 0 24px var(--color-glow), 0 6px 18px var(--color-shadow)',
    cardTexture: 'solar',
    textureOpacity: 0.14,
    diceColor: '#fff5bf',
    diceTextColor: '#1e2028',
    borderStyle: 'solid',
  },
  {
    id: 'necrotic',
    name: 'Necrotic',
    icon: '💀',
    description: 'Dark and sinister undead aesthetic',
    colors: {
      background: '#0d0d0d',
      paper: '#1a1a1a',
      ink: '#c8c8c8',
      accent: '#4a0',
      accentHover: '#5b0',
      border: '#333333',
      shadow: '#00000080',
      muted: '#666666',
      glow: '#44aa0040',
    },
    fonts: {
      heading: '"Copperplate", "Copperplate Gothic Light", "Impact", fantasy',
      body: '"Trebuchet MS", "Lucida Sans Unicode", sans-serif',
    },
    borderRadius: '0px',
    buttonRadius: '0px',
    borderWidth: '1px',
    shadowStyle: '0 0 10px var(--color-shadow), inset 0 0 30px rgba(74, 170, 0, 0.05)',
    cardTexture: 'smoke',
    textureOpacity: 0.3,
    borderStyle: 'solid',
  },
  {
    id: 'modern',
    name: 'Modern',
    icon: '🏢',
    description: 'Sleek contemporary design',
    colors: {
      background: '#f8fafc',
      paper: '#ffffff',
      ink: '#1e293b',
      accent: '#3b82f6',
      accentHover: '#2563eb',
      border: '#e2e8f0',
      shadow: '#64748b20',
      muted: '#64748b',
      glow: 'transparent',
    },
    fonts: {
      heading: '"Inter", "Segoe UI", sans-serif',
      body: '"Inter", "Segoe UI", sans-serif',
    },
    borderRadius: '8px',
    buttonRadius: '8px',
    borderWidth: '1px',
    shadowStyle: '0 4px 16px var(--color-shadow)',
    cardTexture: TEXTURES.none,
    borderStyle: 'solid',
  },
  {
    id: 'steampunk',
    name: 'Steampunk',
    icon: '⚙️',
    description: 'Victorian brass and gears',
    colors: {
      background: '#1c2524',
      paper: '#2b3432',
      ink: '#f1e1bf',
      accent: '#c48a45',
      accentHover: '#e3ad64',
      border: '#9a7045',
      shadow: '#071010b8',
      muted: '#b8a88e',
      glow: 'transparent',
    },
    fonts: {
      heading: '"Rockwell", "Courier New", serif',
      body: '"Consolas", "Lucida Console", monospace',
    },
    borderRadius: '3px',
    buttonRadius: '3px',
    borderWidth: '1px',
    shadowStyle: '0 2px 0 var(--color-shadow), 0 8px 18px var(--color-shadow)',
    cardTexture: 'metal',
    textureOpacity: 0.1,
    borderStyle: 'solid',
  },
  {
    id: 'cyberpunk',
    name: 'Cyberpunk',
    icon: '🌃',
    description: 'Neon lights in a dark future',
    colors: {
      background: '#0f0f23',
      paper: '#24243fff',
      ink: '#eeff00',
      accent: '#ff00ff',
      accentHover: '#cc00cc',
      border: '#ff00ff',
      shadow: '#ff00ff40',
      muted: '#00ffff',
      glow: '#ff00ff',
    },
    fonts: {
      heading: '"Consolas", "Lucida Console", "Monaco", monospace',
      body: '"Consolas", "Lucida Console", "Monaco", monospace',
    },
    borderRadius: '0px',
    buttonRadius: '0px',
    borderWidth: '2px',
    shadowStyle: '0 0 10px var(--color-glow), 0 0 20px var(--color-shadow), 4px 4px 0 var(--color-border)',
    cardTexture: 'tech',
    textureOpacity: 0.4,
    borderStyle: 'solid',
  },
  {
    id: 'nature',
    name: 'Nature',
    icon: '🌿',
    description: 'Organic earthy woodland feel',
    colors: {
      background: '#2d4a3e',
      paper: '#f4f1e0',
      ink: '#7e9e7e',
      accent: '#2d5a3e',
      accentHover: '#1e4a30',
      border: '#5a7247',
      shadow: '#2d3b2d40',
      muted: '#6b7c5a',
      glow: 'transparent',
    },
    fonts: {
      heading: '"Amatic SC", "Trebuchet MS", sans-serif',
      body: '"Nunito", "Verdana", sans-serif',
    },
    borderRadius: '12px',
    buttonRadius: '12px',
    borderWidth: '2px',
    shadowStyle: '0 4px 12px var(--color-shadow)',
    cardTexture: 'leaf',
    textureOpacity: 0.3,
    borderStyle: 'solid',
  },
];

interface ThemeState {
  currentTheme: ThemeId;
  setTheme: (themeId: ThemeId) => void;
}

export const useThemeStore = create<ThemeState>((set) => {
  // Load persisted theme from localStorage
  const persisted = (() => {
    try {
      const raw = localStorage.getItem('ucs:theme');
      if (!raw) return 'default';
      return JSON.parse(raw) as ThemeId;
    } catch {
      return 'default';
    }
  })();

  return {
    currentTheme: persisted,
    setTheme: (themeId) => {
      set({ currentTheme: themeId });
      try {
        localStorage.setItem('ucs:theme', JSON.stringify(themeId));
      } catch (e) {
        console.error('Failed to persist theme', e);
        if (e instanceof DOMException && e.name === 'QuotaExceededError') {
          import('./useStorageWarningStore').then(m => m.useStorageWarningStore.getState().reportSaveFailure());
        }
      }
      applyTheme(themeId);
    },
  };
});

export function applyTheme(themeId: ThemeId | string) {
  const theme = THEMES.find(t => t.id === themeId) || THEMES[0];
  const root = document.documentElement;
  
  root.style.setProperty('--color-background', theme.colors.background);
  root.style.setProperty('--color-paper', theme.colors.paper);
  root.style.setProperty('--color-ink', theme.colors.ink);
  root.style.setProperty('--color-accent', theme.colors.accent);
  root.style.setProperty('--color-accent-hover', theme.colors.accentHover);
  root.style.setProperty('--color-border', theme.colors.border);
  root.style.setProperty('--color-shadow', theme.colors.shadow);
  root.style.setProperty('--color-muted', theme.colors.muted);
  root.style.setProperty('--color-glow', theme.colors.glow);
  root.style.setProperty('--font-heading', theme.fonts.heading);
  root.style.setProperty('--font-body', theme.fonts.body);
  root.style.setProperty('--border-radius', theme.borderRadius);
  root.style.setProperty('--button-radius', theme.buttonRadius || theme.borderRadius);
  root.style.setProperty('--border-width', theme.borderWidth);
  root.style.setProperty('--shadow-style', theme.shadowStyle);
  root.style.setProperty('--card-texture', theme.cardTexture);
  // Use theme's texture key if it's an image texture, otherwise 'none'
  const textureKey = isImageTexture(theme.cardTexture) ? theme.cardTexture : 'none';
  root.style.setProperty('--card-texture-key', textureKey);
  root.style.setProperty('--card-texture-color', '#ffffff');
  root.style.setProperty('--card-texture-opacity', String(theme.textureOpacity ?? 0.15));
  root.style.setProperty('--dice-color', theme.diceColor || theme.colors.paper);
  root.style.setProperty('--dice-text-color', theme.diceTextColor || theme.colors.ink);
  root.style.setProperty('--dice-texture-key', theme.diceTexture || 'none');
  root.style.setProperty('--dice-texture-opacity', String(theme.diceTextureOpacity ?? 0.25));
  root.style.setProperty('--border-style', theme.borderStyle);
  applyCanvasInk(theme.canvasInk, theme.canvasMuted);
}

// Apply a custom theme (from useCustomThemeStore)
export function applyCustomTheme(theme: {
  colors: {
    background: string;
    paper: string;
    ink: string;
    accent: string;
    accentHover: string;
    border: string;
    shadow: string;
    muted: string;
    glow?: string;
  };
  fonts: {
    heading: string;
    body: string;
  };
  borderRadius: string;
  buttonRadius?: string;
  borderWidth: string;
  shadowStyle?: string;
  cardTexture?: string;
  textureColor?: string;
  borderStyle?: string;
  textureOpacity?: number;
  diceColor?: string;
  diceTextColor?: string;
  diceTexture?: string;
  diceTextureOpacity?: number;
}) {
  const root = document.documentElement;
  
  root.style.setProperty('--color-background', theme.colors.background);
  root.style.setProperty('--color-paper', theme.colors.paper);
  root.style.setProperty('--color-ink', theme.colors.ink);
  root.style.setProperty('--color-accent', theme.colors.accent);
  root.style.setProperty('--color-accent-hover', theme.colors.accentHover);
  root.style.setProperty('--color-border', theme.colors.border);
  root.style.setProperty('--color-shadow', theme.colors.shadow);
  root.style.setProperty('--color-muted', theme.colors.muted);
  root.style.setProperty('--color-glow', theme.colors.glow || 'transparent');
  root.style.setProperty('--font-heading', theme.fonts.heading);
  root.style.setProperty('--font-body', theme.fonts.body);
  root.style.setProperty('--border-radius', theme.borderRadius);
  root.style.setProperty('--button-radius', theme.buttonRadius || theme.borderRadius);
  root.style.setProperty('--border-width', theme.borderWidth);
  
  // Convert shadow style preset to CSS
  const shadowCSS = getShadowStyleCSS(theme.shadowStyle || 'hard', theme.colors.glow || 'transparent');
  root.style.setProperty('--shadow-style', shadowCSS);
  
  // Store texture key for components to detect image textures
  const textureKey = theme.cardTexture || 'none';
  root.style.setProperty('--card-texture-key', textureKey);
  
  // Convert texture key to CSS with custom color if provided (returns 'none' for image textures)
  const textureCSS = getTextureCSS(textureKey, theme.textureColor, theme.textureOpacity ?? 0.15);
  root.style.setProperty('--card-texture', textureCSS);
  
  // Store texture metadata for components that render image texture overlays
  root.style.setProperty('--card-texture-color', theme.textureColor || '#ffffff');
  root.style.setProperty('--card-texture-opacity', String(theme.textureOpacity ?? 0.15));
  root.style.setProperty('--dice-color', theme.diceColor || theme.colors.paper);
  root.style.setProperty('--dice-text-color', theme.diceTextColor || theme.colors.ink);
  root.style.setProperty('--dice-texture-key', theme.diceTexture || 'none');
  root.style.setProperty('--dice-texture-opacity', String(theme.diceTextureOpacity ?? 0.25));
  
  root.style.setProperty('--border-style', theme.borderStyle || 'solid');
  applyCanvasInk();
}

// Initialize theme on load
export function initializeTheme() {
  const state = useThemeStore.getState();
  applyTheme(state.currentTheme);
}
