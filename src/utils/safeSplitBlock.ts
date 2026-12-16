import { Extension } from '@tiptap/core';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { canSplit } from '@tiptap/pm/transform';

export function splitBlockAtBoundary(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
  splittableMarks: string[] = [],
): boolean {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || selection.empty || selection.$from.parent.type.spec.code) {
    return false;
  }

  const tr = state.tr.deleteSelection();
  // Deleting a whole leading block can map its start outside every block.
  const mappedStart = tr.mapping.map(selection.from);
  if (tr.doc.resolve(mappedStart).depth !== 0 || !canSplit(tr.doc, tr.selection.from)) {
    return false;
  }

  if (dispatch) {
    const marks = state.storedMarks || (selection.$to.parentOffset ? selection.$from.marks() : null);
    tr.split(tr.selection.from);
    if (marks) tr.ensureMarks(marks.filter((mark) => splittableMarks.includes(mark.type.name)));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

export const SafeSplitBlock = Extension.create({
  name: 'safeSplitBlock',
  priority: 200,
  addKeyboardShortcuts() {
    return {
      Enter: () => splitBlockAtBoundary(
        this.editor.state,
        (tr) => this.editor.view.dispatch(tr),
        this.editor.extensionManager.splittableMarks,
      ),
    };
  },
});
