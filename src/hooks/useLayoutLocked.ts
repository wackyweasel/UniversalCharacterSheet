import { useSheetSettingsStore } from '../store/useSheetSettingsStore';
import { useStore } from '../store/useStore';

/** The layout lock only applies to the canvas view; list and print views ignore it. */
export function useLayoutLocked(): boolean {
  const layoutLocked = useSheetSettingsStore((state) => state.layoutLocked);
  const isCanvas = useStore((state) => state.mode === 'play');
  return layoutLocked && isCanvas;
}
