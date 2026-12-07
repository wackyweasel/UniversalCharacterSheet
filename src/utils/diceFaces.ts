import { formatGameIconName, isGameIconName } from './gameIcons';

/** A custom die face (or one value of a face with several values) that shows a Game Icons icon is written `icon:<name>`. */
const ICON_FACE_PREFIX = 'icon:';
const ICON_FACE_PATTERN = /(?<![a-z])icon:([a-z0-9]+(?:-[a-z0-9]+)*)/g;

export const makeIconFace = (name: string): string => `${ICON_FACE_PREFIX}${name}`;

/** The icon a face value shows, when the whole value is an icon face. */
export function getIconFaceName(face: string): string | null {
  const trimmed = face.trim();
  if (!trimmed.startsWith(ICON_FACE_PREFIX)) return null;
  const name = trimmed.slice(ICON_FACE_PREFIX.length);
  return isGameIconName(name) ? name : null;
}

export type FacePart = { type: 'text'; value: string } | { type: 'icon'; name: string };

/** Splits a face or result text into plain text and the icons written in it. */
export function splitFaceParts(text: string): FacePart[] {
  const parts: FacePart[] = [];
  let last = 0;
  for (const match of text.matchAll(ICON_FACE_PATTERN)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ type: 'text', value: text.slice(last, index) });
    parts.push({ type: 'icon', name: match[1] });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ type: 'text', value: text.slice(last) });
  return parts;
}

export const hasIconFace = (text: string): boolean => text.includes(ICON_FACE_PREFIX) && splitFaceParts(text).some((part) => part.type === 'icon');

/** A face or result as plain text, naming its icons ("sword" for `icon:sword`), for places that cannot draw them. */
export function formatFaceText(text: string): string {
  if (!text.includes(ICON_FACE_PREFIX)) return text;
  return text.replace(ICON_FACE_PATTERN, (_match, name: string) => formatGameIconName(name));
}
