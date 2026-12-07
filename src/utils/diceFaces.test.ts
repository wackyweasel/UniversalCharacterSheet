import { describe, expect, it } from 'vitest';
import { formatFaceText, getIconFaceName, hasIconFace, makeIconFace, splitFaceParts } from './diceFaces';

describe('dice icon faces', () => {
  it('recognizes a whole face that is an icon', () => {
    expect(getIconFaceName(makeIconFace('crossed-swords'))).toBe('crossed-swords');
    expect(getIconFaceName('icon:Not Valid')).toBeNull();
    expect(getIconFaceName('crossed-swords')).toBeNull();
  });

  it('splits faces and results that mix icons with other values', () => {
    expect(splitFaceParts('2icon:skull,poison')).toEqual([
      { type: 'text', value: '2' },
      { type: 'icon', name: 'skull' },
      { type: 'text', value: ',poison' },
    ]);
    expect(hasIconFace('silicon:chip')).toBe(false);
  });

  it('names icons where they cannot be drawn', () => {
    expect(formatFaceText('3icon:crossed-swords | 1icon:skull')).toBe('3crossed swords | 1skull');
    expect(formatFaceText('💀,poison')).toBe('💀,poison');
  });
});
