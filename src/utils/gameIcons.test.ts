import { describe, expect, it } from 'vitest';
import type { InventoryItem } from '../types';
import { applyItemArt, cssColorToHex, DEFAULT_ICON_OPACITY, isGameIconName, isHexColor, normalizeIconOpacity, searchGameIconNames, withIconColor, withItemArt } from './gameIcons';

describe('normalizeIconOpacity', () => {
  it('keeps opacities within 5% to 100% and falls back to the default', () => {
    expect(normalizeIconOpacity(0.5)).toBe(0.5);
    expect(normalizeIconOpacity(0)).toBe(0.05);
    expect(normalizeIconOpacity(3)).toBe(1);
    expect(normalizeIconOpacity(undefined)).toBe(DEFAULT_ICON_OPACITY);
    expect(normalizeIconOpacity('0.8')).toBe(DEFAULT_ICON_OPACITY);
  });
});

describe('searchGameIconNames', () => {
  const names = ['broadsword', 'crossed-swords', 'battle-axe', 'sword-in-stone', 'swordman'];

  it('requires every query word to appear and ignores case', () => {
    expect(searchGameIconNames(names, 'SWORD')).toEqual(['crossed-swords', 'sword-in-stone', 'swordman', 'broadsword']);
    expect(searchGameIconNames(names, 'sword stone')).toEqual(['sword-in-stone']);
    expect(searchGameIconNames(names, 'nothing')).toEqual([]);
  });

  it('returns every name for an empty query', () => {
    expect(searchGameIconNames(names, '  ')).toEqual(names);
  });
});

describe('isGameIconName', () => {
  it('only accepts lowercase kebab-case names', () => {
    expect(isGameIconName('broadsword')).toBe(true);
    expect(isGameIconName('3d-hammer')).toBe(true);
    expect(isGameIconName('<svg>')).toBe(false);
    expect(isGameIconName('Sword')).toBe(false);
    expect(isGameIconName(undefined)).toBe(false);
  });
});

describe('withItemArt', () => {
  const item: InventoryItem = { id: 'i', name: 'Blade', fields: [], image: 'data:image/png;base64,AA' };

  it('replaces an uploaded image with an icon and vice versa', () => {
    const withIcon = withItemArt(item, { icon: 'broadsword' });
    expect(withIcon.icon).toBe('broadsword');
    expect('image' in withIcon).toBe(false);
    const withImage = withItemArt(withIcon, { image: 'data:image/png;base64,BB' });
    expect('icon' in withImage).toBe(false);
    expect(withImage.image).toBe('data:image/png;base64,BB');
  });

  it('works on anything with picture fields, keeping its other properties', () => {
    const node = { id: 'n', name: 'Cleave', icon: 'a', iconColor: '#00ff00' };
    expect(applyItemArt(node, { image: 'data:image/png;base64,AA' })).toEqual({ id: 'n', name: 'Cleave', image: 'data:image/png;base64,AA' });
    expect(applyItemArt(node, { icon: 'b', iconColor: '#112233' })).toEqual({ id: 'n', name: 'Cleave', icon: 'b', iconColor: '#112233' });
    expect(applyItemArt(node, {})).toEqual({ id: 'n', name: 'Cleave' });
    expect(withItemArt(node, { icon: 'c' })).toEqual({ id: 'n', name: 'Cleave', icon: 'c', iconColor: '#00ff00' });
  });

  it('clears both when no art is given', () => {
    const cleared = withItemArt({ ...item, icon: 'x' }, {});
    expect('icon' in cleared || 'image' in cleared).toBe(false);
  });

  it('keeps the icon color when swapping icons, but not for images or when art is removed', () => {
    const colored: InventoryItem = { id: 'i', name: 'Blade', fields: [], icon: 'a', iconColor: '#ff0000' };
    expect(withItemArt(colored, { icon: 'b' }).iconColor).toBe('#ff0000');
    expect('iconColor' in withItemArt(colored, { image: 'data:image/png;base64,AA' })).toBe(false);
    expect('iconColor' in withItemArt(colored, {})).toBe(false);
  });
});

describe('icon colors', () => {
  it('only accepts #rrggbb colors', () => {
    expect(isHexColor('#A1b2C3')).toBe(true);
    ['red', '#fff', '#12345g', 'url(x)', undefined].forEach((value) => expect(isHexColor(value)).toBe(false));
  });

  it('sets, lowercases and removes the color', () => {
    const base: InventoryItem = { id: 'i', name: 'Blade', fields: [], icon: 'a' };
    expect(withIconColor(base, '#AABBCC').iconColor).toBe('#aabbcc');
    expect('iconColor' in withIconColor(withIconColor(base, '#aabbcc'), undefined)).toBe(false);
    expect('iconColor' in withIconColor(base, 'red')).toBe(false);
  });

  it('converts computed CSS colors to hex', () => {
    expect(cssColorToHex('rgb(255, 0, 16)')).toBe('#ff0010');
    expect(cssColorToHex('rgba(0 128 255 / 0.5)')).toBe('#0080ff');
    expect(cssColorToHex('#ABCDEF')).toBe('#abcdef');
    expect(cssColorToHex('transparent')).toBeNull();
  });
});
