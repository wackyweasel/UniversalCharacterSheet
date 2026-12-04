import { useId, useState } from 'react';
import { MAX_TAG_LENGTH, MAX_TAGS_PER_ENTRY, normalizeTags } from '../../utils/compendium';
import { XIcon } from '../icons';

interface ItemTagsEditorProps {
  tags: string[];
  /** Tags already used elsewhere in the compendium, offered while typing. */
  suggestions: string[];
  onChange: (tags: string[]) => void;
  /** Drops the heading, for use inside a titled section. */
  hideHeading?: boolean;
}

/** Adds tags with Enter or a comma (or when leaving the field) and removes them with their × button. */
export function ItemTagsEditor({ tags, suggestions, onChange, hideHeading = false }: ItemTagsEditorProps) {
  const [text, setText] = useState('');
  const listId = useId();
  const full = tags.length >= MAX_TAGS_PER_ENTRY;
  const unused = suggestions.filter((suggestion) => !tags.some((tag) => tag.toLowerCase() === suggestion.toLowerCase()));

  const add = (raw: string) => {
    const incoming = raw.split(',');
    if (incoming.every((part) => !part.trim())) return;
    onChange(normalizeTags([...tags, ...incoming]));
    setText('');
  };

  return (
    <div>
      {!hideHeading && (
        <span className="mb-1 block text-xs font-semibold">
          Tags <span className="font-normal text-theme-muted">(optional, used to filter the compendium)</span>
        </span>
      )}
      {tags.length > 0 && (
        <ul className="mb-1.5 flex flex-wrap gap-1">
          {tags.map((tag) => (
            <li key={tag} className="flex items-center gap-0.5 rounded-full border border-theme-border bg-theme-background py-0.5 pl-2 pr-0.5 text-[11px]">
              <span className="max-w-[10rem] truncate">{tag}</span>
              <button
                type="button"
                aria-label={`Remove tag ${tag}`}
                onClick={() => onChange(tags.filter((entry) => entry !== tag))}
                className="flex h-4 w-4 items-center justify-center rounded-full text-theme-muted hover:bg-theme-accent hover:text-theme-paper"
              >
                <XIcon className="h-2.5 w-2.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        value={text}
        list={listId}
        maxLength={MAX_TAG_LENGTH}
        disabled={full}
        aria-label="Add tag"
        placeholder={full ? `At most ${MAX_TAGS_PER_ENTRY} tags` : 'Add a tag, then press Enter'}
        onChange={(event) => {
          const value = event.target.value;
          if (value.includes(',')) add(value);
          else setText(value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            // Enter adds the tag instead of submitting the entry.
            event.preventDefault();
            add(text);
          } else if (event.key === 'Backspace' && !text && tags.length > 0) {
            onChange(tags.slice(0, -1));
          }
        }}
        onBlur={() => add(text)}
        className="h-8 w-full rounded-button border border-theme-border bg-theme-paper px-2 text-xs text-theme-ink focus:border-theme-accent focus:outline-none"
      />
      <datalist id={listId}>
        {unused.map((suggestion) => <option key={suggestion} value={suggestion} />)}
      </datalist>
    </div>
  );
}
