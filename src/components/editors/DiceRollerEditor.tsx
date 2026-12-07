import { useState, useMemo } from 'react';
import { DiceGroup, CustomDie } from '../../types';
import { EditorProps } from './types';
import { useStore } from '../../store/useStore';
import { TUTORIAL_STEPS, useTutorialStore } from '../../store/useTutorialStore';
import { LabeledNumberField } from './LabeledNumberField';
import { Tooltip } from '../Tooltip';
import { TrashIcon } from '../icons';
import { CollapsibleSection } from './CollapsibleSection';
import { DiceResultOverlayOption } from './DiceResultOverlayOption';
import { resolveDiceExpressionField } from '../../utils/inlineDice';
import { useFormulaLabels } from '../../hooks/useFormulaLabels';
import { formatFaceText, hasIconFace } from '../../utils/diceFaces';
import { FaceContent } from '../widgets/ItemArt';
import { DiceFaceIconButton } from './DiceFaceIconButton';

// Type guard to check if a die is a custom die
const isCustomDie = (die: number | CustomDie): die is CustomDie => {
  return typeof die === 'object' && 'faces' in die && Array.isArray(die.faces);
};

const isNumericFace = (face: string) => face.trim() !== '' && !Number.isNaN(Number(face));

const getFaceOptions = (group: DiceGroup): string[] => {
  if (group.customFaces && group.customFaces.length > 0) {
    return Array.from(new Set(group.customFaces.map(face => String(face))));
  }

  const faceCount = Math.max(1, Math.floor(Number(group.faces) || 1));
  return Array.from({ length: faceCount }, (_, i) => String(i + 1));
};

const getDefaultExplodeOn = (group: DiceGroup): string[] => {
  const options = getFaceOptions(group);
  if (options.length === 0 || !options.every(isNumericFace)) return [];

  const maxFace = Math.max(...options.map(face => Number(face)));
  return options.filter(face => Number(face) === maxFace);
};

const getSelectedExplodeFaces = (group: DiceGroup): string[] => {
  const options = getFaceOptions(group);
  const selected = Array.isArray(group.explodeOn)
    ? group.explodeOn
    : getDefaultExplodeOn(group);

  return selected.map(face => String(face)).filter(face => options.includes(face));
};

const normalizeExplodingSettings = (group: DiceGroup, preferDefaultWhenEmpty = false): DiceGroup => {
  if (!group.explodes) return group;

  const selected = getSelectedExplodeFaces(group);
  const explodeOn = selected.length > 0 || !preferDefaultWhenEmpty
    ? selected
    : getDefaultExplodeOn(group);

  return {
    ...group,
    explodeOn,
    explodeAgain: group.explodeAgain ?? true,
  };
};

const describeExplodeFaces = (group: DiceGroup): string => {
  const selected = getSelectedExplodeFaces(group);
  if (selected.length === 0) return 'Select faces';
  if (selected.length <= 3) return selected.map(formatFaceText).join(', ');
  return `${selected.length} faces`;
};

export function DiceRollerEditor({ widget, updateData }: EditorProps) {
  const {
    diceGroups = [{ count: 1, faces: 20 }],
    modifier = 0,
    fieldLabels = {},
    fieldFormulas = {},
    diceUseExpression: useDiceExpression = false,
    diceExpression = '',
  } = widget.data;
  const formulaLabels = useFormulaLabels(useDiceExpression && /[@{]/.test(diceExpression));
  const diceExpressionError = diceExpression.trim() === '' ? undefined : resolveDiceExpressionField(diceExpression, formulaLabels).reason;
  const diceExpressionInvalid = diceExpressionError !== undefined;
  const [customFacesModal, setCustomFacesModal] = useState<{ open: boolean; groupIndex: number; faces: string[]; diceName: string }>({ open: false, groupIndex: -1, faces: [], diceName: '' });
  const [newFaceValue, setNewFaceValue] = useState('');

  const setFieldLabel = (field: string, labelName: string | undefined) => {
    const updated = { ...fieldLabels };
    if (labelName) updated[field] = labelName;
    else delete updated[field];
    updateData({ fieldLabels: updated });
  };

  const setFieldFormula = (field: string, formula: string | undefined) => {
    const updated = { ...fieldFormulas };
    if (formula) updated[field] = formula;
    else delete updated[field];
    updateData({ fieldFormulas: updated });
  };

  // Get all custom dice from the current character (from both DICE_ROLLER and DICE_TRAY widgets)
  const characters = useStore(state => state.characters);
  const activeCharacterId = useStore(state => state.activeCharacterId);
  const tutorialStep = useTutorialStore((state) => state.tutorialStep);
  const advanceTutorial = useTutorialStore((state) => state.advanceTutorial);

  // The tutorial fills in an example so its roll button is ready to use.
  const toggleDiceExpression = (checked: boolean) => {
    const isTutorialStep = tutorialStep !== null && TUTORIAL_STEPS[tutorialStep]?.id === 'advanced-use-dice-expression';
    updateData({
      diceUseExpression: checked,
      ...(isTutorialStep && checked && !diceExpression.trim() ? { diceExpression: '2d20kh' } : {}),
    });
    if (isTutorialStep && checked) advanceTutorial();
  };
  
  const existingCustomDice = useMemo(() => {
    const activeChar = characters.find(c => c.id === activeCharacterId);
    if (!activeChar) return [];
    
    const customDice: { name: string; faces: string[] }[] = [];
    
    // Search all sheets for dice roller and dice tray widgets with custom dice
    for (const sheet of activeChar.sheets) {
      for (const w of sheet.widgets) {
        // Check DICE_ROLLER widgets
        if (w.type === 'DICE_ROLLER' && w.data.diceGroups) {
          for (const group of w.data.diceGroups as DiceGroup[]) {
            if (group.customFaces && group.customFaces.length > 0 && group.customDiceName) {
              // Avoid duplicates by name
              if (!customDice.some(d => d.name === group.customDiceName)) {
                customDice.push({
                  name: group.customDiceName,
                  faces: group.customFaces
                });
              }
            }
          }
        }
        // Check DICE_TRAY widgets
        if (w.type === 'DICE_TRAY' && w.data.availableDice) {
          for (const die of w.data.availableDice as (number | CustomDie)[]) {
            if (isCustomDie(die) && die.name) {
              // Avoid duplicates by name
              if (!customDice.some(d => d.name === die.name)) {
                customDice.push({
                  name: die.name,
                  faces: die.faces
                });
              }
            }
          }
        }
      }
    }
    
    return customDice;
  }, [characters, activeCharacterId]);

  const loadExistingDice = (diceName: string) => {
    const dice = existingCustomDice.find(d => d.name === diceName);
    if (dice) {
      setCustomFacesModal(prev => ({
        ...prev,
        diceName: dice.name,
        faces: [...dice.faces]
      }));
    }
  };

  const updateDiceGroup = (index: number, field: 'count' | 'faces' | 'customFaces' | 'customDiceName' | 'explodes' | 'explodeOn' | 'explodeAgain', value: number | string | string[] | boolean) => {
    const newGroups = [...diceGroups];
    let updatedGroup = { ...newGroups[index], [field]: value } as DiceGroup;

    if (field === 'explodes' && value === true) {
      updatedGroup = normalizeExplodingSettings(updatedGroup, true);
    } else if (updatedGroup.explodes && (field === 'faces' || field === 'customFaces')) {
      updatedGroup = normalizeExplodingSettings(updatedGroup, true);
    }

    newGroups[index] = updatedGroup;
    updateData({ diceGroups: newGroups });
  };

  const toggleExplodeFace = (index: number, face: string) => {
    const group = diceGroups[index];
    const selected = getSelectedExplodeFaces(group);
    const nextSelected = selected.includes(face)
      ? selected.filter(selectedFace => selectedFace !== face)
      : [...selected, face];

    updateDiceGroup(index, 'explodeOn', nextSelected);
  };

  const updateDiceGroupAutomation = (index: number, updates: Pick<Partial<DiceGroup>, 'countLabel' | 'countFormula'>) => {
    const newGroups = [...diceGroups];
    newGroups[index] = { ...newGroups[index], ...updates };
    updateData({ diceGroups: newGroups });
  };

  const openCustomFacesModal = (index: number) => {
    const currentFaces = diceGroups[index].customFaces || [];
    const currentName = diceGroups[index].customDiceName || '';
    setCustomFacesModal({ open: true, groupIndex: index, faces: [...currentFaces], diceName: currentName });
    setNewFaceValue('');
  };

  const closeCustomFacesModal = () => {
    setCustomFacesModal({ open: false, groupIndex: -1, faces: [], diceName: '' });
    setNewFaceValue('');
  };

  const saveCustomFaces = () => {
    if (customFacesModal.groupIndex >= 0) {
      const newGroups = [...diceGroups];
      if (customFacesModal.faces.length > 0) {
        newGroups[customFacesModal.groupIndex] = normalizeExplodingSettings({ 
          ...newGroups[customFacesModal.groupIndex], 
          customFaces: customFacesModal.faces,
          customDiceName: customFacesModal.diceName.trim() || undefined,
          faces: customFacesModal.faces.length // Update faces count to match custom faces
        }, true);
      } else {
        // Remove customFaces if empty
        const { customFaces, customDiceName, ...rest } = newGroups[customFacesModal.groupIndex];
        newGroups[customFacesModal.groupIndex] = normalizeExplodingSettings(rest as DiceGroup, true);
      }
      updateData({ diceGroups: newGroups });
    }
    closeCustomFacesModal();
  };

  const addCustomFace = () => {
    if (newFaceValue.trim()) {
      setCustomFacesModal(prev => ({ ...prev, faces: [...prev.faces, newFaceValue.trim()] }));
      setNewFaceValue('');
    }
  };

  const removeCustomFace = (faceIndex: number) => {
    setCustomFacesModal(prev => ({ ...prev, faces: prev.faces.filter((_, i) => i !== faceIndex) }));
  };

  const clearCustomFaces = (index: number) => {
    const newGroups = [...diceGroups];
    const { customFaces, customDiceName, ...rest } = newGroups[index];
    newGroups[index] = normalizeExplodingSettings({ ...rest, faces: 6 } as DiceGroup, true); // Reset to d6
    updateData({ diceGroups: newGroups });
  };

  const addDiceGroup = () => {
    updateData({ diceGroups: [...diceGroups, { count: 1, faces: 6 }] });
  };

  const removeDiceGroup = (index: number) => {
    if (diceGroups.length > 1) {
      const newGroups = diceGroups.filter((_: DiceGroup, i: number) => i !== index);
      updateData({ diceGroups: newGroups });
    }
  };

  return (
    <div className="widget-editor widget-editor--dice-roller space-y-4">

      <CollapsibleSection>
        <div className="widget-editor__section-heading">
          <h3 id={`dice-display-title-${widget.id}`} className="widget-editor__section-title">Display</h3>
        </div>
        <DiceResultOverlayOption widget={widget} updateData={updateData} />
      </CollapsibleSection>

      <CollapsibleSection>
        <div className="widget-editor__section-heading">
          <h3 id={`dice-groups-title-${widget.id}`} className="widget-editor__section-title">Dices</h3>
          <span className="widget-editor__section-count">{useDiceExpression ? 1 : diceGroups.length}</span>
          <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs font-normal text-theme-ink" onClick={(e) => e.stopPropagation()}>
            <input
              type="checkbox"
              checked={useDiceExpression}
              onChange={(e) => toggleDiceExpression(e.target.checked)}
              data-tutorial="advanced-use-dice-expression"
              className="w-4 h-4 rounded border-theme-border text-theme-accent focus:ring-theme-accent"
            />
            <span>Use dice expression</span>
          </label>
        </div>
        {useDiceExpression ? (
          <div>
            <label htmlFor={`dice-expression-${widget.id}`} className="sr-only">Dice expression</label>
            <textarea
              id={`dice-expression-${widget.id}`}
              data-tutorial="advanced-dice-expression"
              rows={2}
              value={diceExpression}
              onChange={(e) => updateData({ diceExpression: e.target.value })}
              placeholder="e.g. 2d8 + 3, 4d6dl, 2d20kh, {@amount}d@faces"
              aria-invalid={diceExpressionInvalid}
              className="w-full resize-y px-3 py-2 border border-theme-border rounded-button bg-theme-paper text-theme-ink text-sm font-mono focus:outline-none focus:border-theme-accent"
            />
            <p className={`mt-1 text-[11px] ${diceExpressionInvalid ? 'text-red-500' : 'text-theme-muted'}`}>
              {diceExpressionInvalid
                ? `Not a valid dice expression: ${diceExpressionError}. Use dice and numbers added or subtracted, such as 2d8 + 3.`
                : 'Dice added or subtracted, with kh/kl (keep) and dh/dl (drop). Use @labels or {formulas} for count, faces and keep, e.g. {@level}d@faces. The modifier below is added to the result.'}
            </p>
          </div>
        ) : (<>
        <div className="space-y-2">
          {diceGroups.map((group: DiceGroup, index: number) => (
            <div key={index} className="flex flex-col gap-1 rounded-button border border-theme-border bg-theme-paper p-2">
              <LabeledNumberField
                value={group.count}
                onChange={(v) => updateDiceGroup(index, 'count', Math.max(1, v))}
                fieldLabel={group.countLabel}
                onFieldLabelChange={(l) => updateDiceGroupAutomation(index, { countLabel: l })}
                formula={group.countFormula}
                onFormulaChange={(f) => updateDiceGroupAutomation(index, { countFormula: f })}
                min={1}
                compact
                controlHeight="input"
                allowEmpty
                hideStepperButtons
                renderRow={({ controls }) => (
                  <div className="flex items-center gap-2 flex-wrap">
                    {controls}
                    <span className="text-theme-ink">d</span>
                    <input
                      type="number"
                      min="1"
                      value={group.faces}
                      onChange={(e) => updateDiceGroup(index, 'faces', e.target.value === '' ? '' : parseInt(e.target.value) || '')}
                      onBlur={(e) => updateDiceGroup(index, 'faces', Math.max(1, parseInt(e.target.value) || 1))}
                      className="h-10 w-16 px-2 border border-theme-border rounded-button bg-theme-paper text-theme-ink text-sm text-center [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      disabled={!!group.customFaces?.length}
                      title={group.customFaces?.length ? 'Faces set by custom faces' : ''}
                    />
                    <Tooltip content="Set custom faces">
                      <button
                        type="button"
                        onClick={() => openCustomFacesModal(index)}
                        className={`h-10 px-2 border border-theme-border rounded-button text-xs hover:bg-theme-accent hover:text-theme-paper ${
                          group.customFaces?.length ? 'bg-theme-accent text-theme-paper' : 'bg-theme-paper text-theme-ink'
                        }`}
                      >
                        Custom Faces
                      </button>
                    </Tooltip>
                    {group.customFaces?.length ? (
                      <Tooltip content="Clear custom faces">
                        <button
                          type="button"
                          onClick={() => clearCustomFaces(index)}
                          className="flex h-10 w-10 items-center justify-center rounded-button border border-theme-border text-orange-500 hover:border-orange-500 hover:text-orange-700"
                        >
                          ✕
                        </button>
                      </Tooltip>
                    ) : null}
                      <label className="inline-flex h-10 items-center gap-1 px-2 border border-theme-border rounded-button text-xs text-theme-ink hover:border-theme-accent cursor-pointer">
                        <input
                          type="checkbox"
                          checked={!!group.explodes}
                          onChange={(e) => updateDiceGroup(index, 'explodes', e.target.checked)}
                          className="w-3 h-3 border border-theme-border rounded bg-theme-paper text-theme-accent focus:ring-theme-accent"
                        />
                        <span>Explode</span>
                      </label>
                    {diceGroups.length > 1 && (
                      <Tooltip content="Delete dice group">
                        <button
                          type="button"
                          onClick={() => removeDiceGroup(index)}
                          aria-label={`Delete dice group ${index + 1}`}
                          className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-button border border-theme-border text-red-500 transition-colors hover:border-red-500 hover:text-red-700"
                        >
                          <TrashIcon className="h-4 w-4" />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                )}
              />
              {group.customFaces?.length ? (
                <div className="text-xs text-theme-muted ml-2 flex flex-wrap gap-1">
                  {group.customDiceName && <span className="font-medium text-theme-ink">{group.customDiceName}:</span>}
                  <span className="italic">Faces:</span>
                  {group.customFaces.map((face, i) => (
                    <span key={i} className="bg-theme-border/30 px-1 rounded"><FaceContent text={face} /></span>
                  ))}
                </div>
              ) : null}
              {group.explodes ? (
                <div className="ml-2 flex flex-wrap items-start gap-2 text-xs">
                  <details className="relative">
                    <summary className="inline-flex h-10 list-none items-center [&::-webkit-details-marker]:hidden cursor-pointer select-none px-2 border border-theme-border rounded-button bg-theme-paper text-theme-ink hover:border-theme-accent">
                      Triggers: {describeExplodeFaces(group)}
                    </summary>
                    <div className="mt-1 w-44 max-h-36 overflow-y-auto border border-theme-border rounded-button bg-theme-paper p-1 shadow-sm">
                      {getFaceOptions(group).map(face => (
                        <label
                          key={face}
                          className="flex items-center gap-2 px-2 py-1 rounded text-theme-ink hover:bg-theme-border/30 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={getSelectedExplodeFaces(group).includes(face)}
                            onChange={() => toggleExplodeFace(index, face)}
                            className="w-3 h-3 border border-theme-border rounded bg-theme-paper text-theme-accent focus:ring-theme-accent"
                          />
                          <span className="truncate"><FaceContent text={face} /></span>
                        </label>
                      ))}
                    </div>
                  </details>
                  <label className="inline-flex h-10 items-center gap-1 px-2 border border-theme-border rounded-button text-theme-ink hover:border-theme-accent cursor-pointer">
                    <input
                      type="checkbox"
                      checked={group.explodeAgain ?? true}
                      onChange={(e) => updateDiceGroup(index, 'explodeAgain', e.target.checked)}
                      className="w-3 h-3 border border-theme-border rounded bg-theme-paper text-theme-accent focus:ring-theme-accent"
                    />
                    <span>Chain explosions</span>
                  </label>
                </div>
              ) : null}
            </div>
          ))}
        </div>
        <div className="widget-editor__add-row">
          <button
            onClick={addDiceGroup}
            className="h-10 rounded-button border border-theme-border px-3 text-sm text-theme-ink hover:bg-theme-accent hover:text-theme-paper"
          >
            + Add Dice
          </button>
        </div>
        </>)}
      </CollapsibleSection>
      
      <CollapsibleSection>
        <div className="widget-editor__section-heading">
          <h3 id={`modifier-title-${widget.id}`} className="widget-editor__section-title">Modifier</h3>
        </div>
        <LabeledNumberField
          value={modifier}
          onChange={(v) => updateData({ modifier: v })}
          controlHeight="input"
          allowEmpty
          tutorialTargetPrefix="automation-dice-modifier"
          fieldLabel={fieldLabels['modifier']}
          onFieldLabelChange={(l) => setFieldLabel('modifier', l)}
          formula={fieldFormulas['modifier']}
          onFormulaChange={(f) => setFieldFormula('modifier', f)}
        />
      </CollapsibleSection>

      {/* Custom Faces Modal */}
      {customFacesModal.open && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={closeCustomFacesModal}>
          <div 
            className="bg-theme-paper border-2 border-theme-border rounded-lg p-4 w-96 max-h-[80vh] overflow-y-auto shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-theme-ink mb-4">Custom Dice Faces</h3>
            
            {/* Copy from existing custom dice */}
            {existingCustomDice.length > 0 && (
              <div className="mb-4">
                <label className="block text-sm font-medium text-theme-ink mb-1">Copy from existing dice</label>
                <select
                  className="w-full px-3 py-2 border border-theme-border rounded-button bg-theme-paper text-theme-ink text-sm"
                  value=""
                  onChange={(e) => {
                    if (e.target.value) {
                      loadExistingDice(e.target.value);
                    }
                  }}
                >
                  <option value="">Select a custom dice to copy...</option>
                  {existingCustomDice.map((dice) => (
                    <option key={dice.name} value={dice.name}>
                      {dice.name} ({dice.faces.length} faces)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Dice Name */}
            <div className="mb-4">
              <label className="block text-sm font-medium text-theme-ink mb-1">Dice Name (optional)</label>
              <input
                type="text"
                value={customFacesModal.diceName}
                onChange={(e) => setCustomFacesModal(prev => ({ ...prev, diceName: e.target.value }))}
                placeholder="e.g., Fate Die, Doom Die, Attack Die"
                className="w-full px-3 py-2 border border-theme-border rounded-button bg-theme-paper text-theme-ink text-sm"
              />
            </div>

            <p className="text-sm text-theme-muted mb-4">
              Add any values for dice faces: numbers, emojis, symbols, or text.<br/>
              <span className="font-medium">Tip:</span> Use <code className="bg-theme-border/30 px-1 rounded">,</code> to put multiple values on one face (e.g., <code className="bg-theme-border/30 px-1 rounded">💀,poison</code> or <code className="bg-theme-border/30 px-1 rounded">2,⚔️</code>)
            </p>
            
            {/* Add new face */}
            <div className="flex gap-2 mb-4">
              <input
                type="text"
                value={newFaceValue}
                onChange={(e) => setNewFaceValue(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addCustomFace()}
                placeholder="e.g., 💀, poison, 5, or 💀,poison"
                className="flex-1 px-3 py-2 border border-theme-border rounded-button bg-theme-paper text-theme-ink text-sm"
              />
              <button
                onClick={addCustomFace}
                className="px-3 py-2 bg-theme-accent text-theme-paper rounded-button text-sm hover:opacity-90"
              >
                Add
              </button>
            </div>
            {hasIconFace(newFaceValue) && (
              <p className="-mt-2 mb-4 text-sm text-theme-muted">Preview: <span className="text-theme-ink"><FaceContent text={newFaceValue} /></span></p>
            )}

            {/* Current faces */}
            <div className="mb-4">
              <label className="block text-sm font-medium text-theme-ink mb-2">
                Current Faces ({customFacesModal.faces.length})
              </label>
              {customFacesModal.faces.length === 0 ? (
                <p className="text-sm text-theme-muted italic">No custom faces added yet</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {customFacesModal.faces.map((face, i) => (
                    <div 
                      key={i} 
                      className="flex items-center gap-1 bg-theme-border/30 px-2 py-1 rounded-button group"
                    >
                      <span className="text-theme-ink"><FaceContent text={face} /></span>
                      <button
                        onClick={() => removeCustomFace(i)}
                        className="text-red-500 hover:text-red-700 text-xs opacity-60 group-hover:opacity-100"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Quick add common values */}
            <div className="mb-4">
              <label className="block text-sm font-medium text-theme-ink mb-2">Quick Add (click to append to input)</label>
              <div className="flex flex-wrap gap-1">
                {['💀', '⚔️', '🛡️', '✨', '🔥', '❄️', '⚡', 'miss', 'hit', 'crit', 'poison', 'bleed', 'stun', '1', '2', '3'].map((val) => (
                  <button
                    key={val}
                    onClick={() => setNewFaceValue(prev => prev ? `${prev},${val}` : val)}
                    className="px-2 py-1 border border-theme-border rounded-button text-xs hover:bg-theme-accent hover:text-theme-paper"
                  >
                    {val}
                  </button>
                ))}
                <DiceFaceIconButton onPick={(face) => setNewFaceValue(prev => prev ? `${prev},${face}` : face)} />
              </div>
            </div>

            {/* Action buttons */}
            <div className="flex justify-end gap-2 pt-2 border-t border-theme-border">
              <button
                onClick={closeCustomFacesModal}
                className="px-4 py-2 border border-theme-border rounded-button text-sm text-theme-ink hover:bg-theme-muted hover:text-theme-paper"
              >
                Cancel
              </button>
              <button
                onClick={saveCustomFaces}
                className="px-4 py-2 bg-theme-accent text-theme-paper rounded-button text-sm hover:opacity-90"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
