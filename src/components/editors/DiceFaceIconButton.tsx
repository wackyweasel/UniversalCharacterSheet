import { useState } from 'react';
import { makeIconFace } from '../../utils/diceFaces';
import { SearchIcon } from '../icons';
import { ItemIconPicker } from '../widgets/ItemIconPicker';

/** Opens the icon picker and hands back the chosen icon as a die face value. */
export function DiceFaceIconButton({ onPick }: { onPick: (face: string) => void }) {
  const [pickerOpen, setPickerOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setPickerOpen(true)}
        className="inline-flex items-center gap-1.5 px-2 py-1 border border-theme-border rounded-button text-xs text-theme-ink hover:bg-theme-accent hover:text-theme-paper"
      >
        <SearchIcon className="h-3.5 w-3.5" />
        Choose an icon
      </button>
      {pickerOpen && (
        <ItemIconPicker
          onClose={() => setPickerOpen(false)}
          onSelect={(icon) => {
            onPick(makeIconFace(icon));
            setPickerOpen(false);
          }}
        />
      )}
    </>
  );
}
