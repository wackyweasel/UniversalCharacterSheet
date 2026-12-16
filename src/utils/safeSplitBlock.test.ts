import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { splitBlockAtBoundary } from './safeSplitBlock';

const schema = getSchema([StarterKit]);
const paragraph = (text: string) => schema.nodes.paragraph.create(null, schema.text(text));

function stateWithSelection(from: number, to: number) {
  const doc = schema.nodes.doc.create(null, [paragraph('First'), paragraph('Second')]);
  return EditorState.create({ doc, selection: TextSelection.create(doc, from, to) });
}

describe('splitBlockAtBoundary', () => {
  it('replaces a selection ending at the next paragraph start with a paragraph break', () => {
    const state = stateWithSelection(1, 8);
    let result = state;
    expect(splitBlockAtBoundary(state, (tr) => { result = state.apply(tr); })).toBe(true);
    expect(result.doc.toJSON()).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: 'Second' }] },
      ],
    });
    expect(result.selection.from).toBe(3);
  });

  it('leaves ordinary selections and cursors to the normal Enter handlers', () => {
    for (const [from, to] of [[1, 1], [1, 6], [2, 8], [1, 9]]) {
      expect(splitBlockAtBoundary(stateWithSelection(from, to))).toBe(false);
    }
  });

  it('handles a selection starting in a nested block', () => {
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.blockquote.create(null, paragraph('First')),
      paragraph('Second'),
    ]);
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, 2, 10) });
    let result = state;
    expect(splitBlockAtBoundary(state, (tr) => { result = state.apply(tr); })).toBe(true);
    expect(result.doc.toJSON()).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: 'Second' }] },
      ],
    });
  });

  it('leaves code blocks to the normal Enter handler', () => {
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.codeBlock.create(null, schema.text('First')),
      paragraph('Second'),
    ]);
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, 1, 8) });
    expect(splitBlockAtBoundary(state)).toBe(false);
  });
});
