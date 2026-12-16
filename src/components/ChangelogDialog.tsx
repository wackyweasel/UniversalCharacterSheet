import { useEffect, useRef, useState } from 'react';
import packageInfo from '../../package.json';
import { useStore } from '../store/useStore';
import { useTelemetryStore } from '../store/useTelemetryStore';
import { getInitiallyExpandedVersions } from '../utils/changelog';
import { ChevronDownIcon, ChevronUpIcon, MessageIcon, XIcon } from './icons';

const LAST_SEEN_VERSION_STORAGE_KEY = 'ucs:lastSeenVersion';

// Brand-new users (nothing stored) are not shown a changelog, except existing users upgrading to 1.10.0.
function shouldShowChangelogOnLoad(hasCharacters: boolean, lastSeen: string | null): boolean {
  if (lastSeen === null) return packageInfo.version === '1.10.0' && hasCharacters;
  return lastSeen !== packageInfo.version;
}

// Decides once, after the workspace is ready, whether to auto-open the changelog for a new version.
export function useChangelogOnLoad(ready: boolean): [{ lastSeenVersion: string | null } | null, () => void] {
  const [changelog, setChangelog] = useState<{ lastSeenVersion: string | null } | null>(null);
  const checkedRef = useRef(false);

  useEffect(() => {
    if (!ready || checkedRef.current) return;
    checkedRef.current = true;
    try {
      const lastSeenVersion = localStorage.getItem(LAST_SEEN_VERSION_STORAGE_KEY);
      if (shouldShowChangelogOnLoad(useStore.getState().characters.length > 0, lastSeenVersion)) {
        setChangelog({ lastSeenVersion });
      }
      localStorage.setItem(LAST_SEEN_VERSION_STORAGE_KEY, packageInfo.version);
    } catch {
      // Storage unavailable; the version is simply not remembered.
    }
  }, [ready]);

  return [changelog, () => setChangelog(null)];
}

const CHANGELOG_ENTRIES = [
  {
    version: '1.23.1',
    changes: [
      'Rich text: fixed an error when pressing Enter with text selected across paragraphs.',
      'Tables: fixed a character crash when opening Formulas after formatting rows or columns.',
      'Resource pools: fixed a character crash caused by automatic symbol sizing.',
      'Number fields: fixed a possible crash when changing min/max settings with browser translation enabled.',
      'Canvas: bounded mouse-wheel panning and added edge scrolling while dragging widgets.',
    ],
  },
  {
    version: '1.23.0',
    changes: [
      'Events: the icon picker for an "Add an item" effect now opens in front of the event editor instead of behind it.',
      'Live sessions: share multiple characters in Co-Edit or Table / VTT. Expand "Share additional characters" when starting, or add them later in "Characters & access". Expand a character to choose who can open it. Players can switch between shared characters from the session dock. In Table mode, the same menu includes their own character and the table board.',
      'Live sessions: the invite link is now the same every time you host from the same browser, so you can reuse the link you already sent. A new "Generate a new link" button in the session window replaces it (this disconnects everyone and restarts the session).',
      'Live sessions: the session dock at the bottom of the screen now has a solid background instead of a translucent one, and it no longer overlaps the camera control bar on narrower screens.',
    ],
  },
  {
    version: '1.22.3',
    changes: [
      'Mausritter inventory: hover an item to raise or lower its quantity with − / + buttons, and the quantity now always shows as a small badge on the item.',
      'You can now choose an icon and icon color for an item directly when adding it to a Mausritter inventory.',
    ],
  },
  {
    version: '1.22.2',
    changes: [
      'Notes: new default font size setting. A size picked in the toolbar with nothing selected now applies to everything you type afterwards.',
      'Notes: clicking puts the cursor where you clicked and no longer pans the sheet. A new setting can keep it at the end instead.',
      'Game icons can now be used in Image widgets, as faint backgrounds on Number display numbers and Rest/Event buttons (color and opacity), on Conditions chips, on the back of Deck of Cards cards, and as custom dice faces.',
    ],
  },
  {
    version: '1.22.1',
    changes: [
      'Item dialog (Inventory, Equipment, Codex and Compendium): reorganized into clear sections. Description, Quantity and Map token can be switched on, while Attributes, Effects, Tags and Grid shape expand on demand.',
      'Compendium: a Grid Map token now uses the entry\'s icon or image by default, and you can still upload a different token image.',
      'Equipment: an item\'s icon or image is now a faint picture filling the whole card behind its name and attributes, so it looks right at any slot size or shape. A new "Show item pictures" option in the widget editor turns the pictures off.',
    ],
  },
  {
    version: '1.22.0',
    changes: [
      'New Mausritter inventory widget: a grid where every item covers squares in its own shape. Drag items around the grid, or between it and any Inventory, Equipment or Codex widget and the Compendium. A preview shows where the item would land, and a drop that does not fit does nothing.',
      'Item shapes: pick any squares in the item editor (L shapes, rings with a hole, pieces that do not touch). The item image or icon fills the shape, and other items can fit into its holes. The shape can also be set on Compendium entries.',
      'Hover an item on the grid (or tap it on a touch device) to see its attributes. Click it with a mouse to edit it. The widget tracks weight and encumbrance like Inventory and Equipment (container and global weight). The widget editor sets the grid size and warns before removing items that no longer fit.',
      'Icons and images for items: choose from about 4,000 game-icons.net icons (by Lorc, Delapouite and contributors, CC BY 3.0) with a searchable picker, or upload your own image. Available in Inventory, Equipment, Codex, Mausritter inventory and the Compendium, and shown next to the item. Icons follow the theme colors by default, and each icon can be given its own color. Skills in the Skill tree can have an icon or image too. The icon library loads the first time it is needed.',
      'Compendium tags: give entries optional tags, then filter the compendium by one or more tags (entries must have all the selected tags). Tags are searchable, shown on entries, and included in compendium export and import.',
    ],
  },
  {
    version: '1.21.0',
    changes: [
      'New Actions widget: track actions, bonus actions, reactions and more per turn, with custom icons, and auto refill from the Initiative Tracker.',
      'Add Widget: widgets are regrouped into clearer categories (Combat, Trackers & Resources, Buttons, Gear & Abilities, Notes & Layout).',
      'Compendium: a Codex widget can link the stat block of a section so new entries start with its attributes, and the "Add entry" dialog now shows them.',
      'Event graph: conditional and End nodes now have distinct shapes.',
      '3D dice: more shapes (d24, d28, d30, d48, d60, d120...) and fixed an issue where the coin (d2) did not show the right result.',
      'Number Display: secondary numbers can now be filled automatically from a formula.',
      'Canvas: new button next to Fit locks the layout (hides edit and +/- buttons, disables moving, resizing and attaching).',
      'Deck of Cards: option to hide the Shuffle, Inspect and Reset buttons, and a right-click (or long-press) menu on the deck for them.',
    ],
  },
  {
    version: '1.20.0',
    changes: [
      'New (Experimental): Table / VTT Mode for Live Sessions! Host a shared GM board while players join with their own characters.',
      'Auto-syncs portraits, HP, custom tracked stats, conditions, and initiative bonuses across the table — with one-click switching between your sheet and the Table Board.',
      'GM Controls & Privacy: GM-only hidden sheets, private token stats, Whisper to GM / GM Secret rolls, Spectator links, room locking, and live read-only sheet inspection.',
      'Per-player dynamic Fog of War with wall-aware line of sight, interactive Doors, rectangle & circle wall tools, AoE spell templates (Circle, Cone, Line, Cube).',
      'Compendium Bestiary → Grid Map: define reusable enemy stat-block templates in the Compendium, drag or click-to-place monsters straight onto the map, and inspect their stat block right from the token.',
      'Click-to-Place & Initiative Sync: drop connected players straight onto the map, add players or monsters to Initiative in one click, and track turns with active-turn token halos.',
      'Grid map widget now has a grid-free mode.',
    ],
  },
  {
    version: '1.19.1',
    changes: [
      'Compendium: weight is now optional. Tick "Include weight" on an entry to give it the standard weight attribute, which Inventory and Equipment widgets use for encumbrance when you copy the entry.',
      'Equipment: the item dialog now has a "Clone item" button, like Inventory. The clone goes in the same slot if it has room, otherwise in the first free slot.',
      'Events: Yes or no question nodes in the event graph now have two output paths, one for each answer, labeled with the Yes and No button text.',
      'Themes: added Dark Medieval and Holy Light (plus Empyrean in Community Themes), and refreshed Medieval, Pen & Paper, Classic Dark, and Nature.',
    ],
  },
  {
    version: '1.19.0',
    changes: [
      'New: Live sessions. Open the menu and choose "Live Session" to share a link to your current character. Anyone with the link can edit the sheet with you in real time, with no account or setup. Guests work on a temporary copy and can save it to their own workspace. Only the host\'s workspace is saved, and the session ends when the host closes the tab. You can see everyone\'s pointer on the sheet, and a box in the bottom left lists who is connected. The timeline is shared during a session and shows who did what.',
      'Grid Map: click a token to open its details. Add health bars, numbers, text and conditions, choose which ones show on the token, and give it an optional image. The grid also gets line style, opacity and thickness options, a background color and an optional background image.',
    ],
  },
  {
    version: '1.18.3',
    changes: [
      'Table column and row formulas can now use the labels of other columns or rows. Each row uses its own values. Ex: a column formula "@bonus + @base" adds the "base" cell of the same row.',
      'Table: fixed dragging a row to reorder it, which moved the camera instead.',
            'Converting a widget to a List no longer hides items past the fifth.',
      'Resizing attached widgets by their shared edge now moves both widgets\' edges.',
      'Number Display widgets in Auto layout now spread their numbers evenly across rows.',
    ],
  },
  {
    version: '1.18.2',
    changes: [
      'Event dice rolls can now have a target number, with one path out for a roll that reaches it (greater or equal) and one for a roll that falls short (smaller).',
      'Event graph: connect the end of a Yes or No path to any other step or effect, even in another branch, or to the End node, to jump there directly. Drag from the end of the path, or click it and then click the target. Click the × on a jump link to remove it.',
    ],
  },
  {
    version: '1.18.1',
    changes: [
      'New event editor: events are now built as a graph of linked nodes, with a + on each link to add effects and conditions.',
      'Events can now branch, with nested conditions, an "End the event" effect, and a graph that can run left to right or top to bottom.',
      'New event effect: show a message or question, with a title, an icon and a description, plus yes/no, choices, dropdown, slider and other inputs. The event continues with the answer.',
      '"Write in the timeline" now adds its own timeline entry, and dice rolls in an event can hide their result dialog.',
      'Event timeline entries now list only what happened, one effect per line.',
    ],
  },
  {
    version: '1.18.0',
    changes: [
      'New type of automation : Effects. These are a simple way to add bonuses and penalties to stats or any value in your character sheet. Ex: a ring that gives +1 strength. An armor that gives +2 AC. Effects are not as powerful as formulas, but they are simpler to setup. ',
      'Effects can be added to these widgets : Inventory, Equipment, Codex, Temporary effects, Skill tree, conditions, checklist, switch (and switches from a mixed field widget) and threshold track.',
      'Combined all types of automation (effects, labels + formulas and events) in the new Automations panel.',
      'Events can now use items from the compendium, events can be duplicated, and dice rolls in an event can target all writable numeric values from a widget with shared or separate dice rolls.',
      'Reworked the Automations, Formulas, Events and Various tutorials, including table and inline formulas.',
      'New Compendium tutorial: create an item with Effects, equip it, and watch its bonuses apply and reverse.',
    ],
  },
  {
    version: '1.17.1',
    changes: [
      'Notes: fixed a crash that could occur when trying to type in a note widget.',
    ],
  },
  {
    version: '1.17.0',
    changes: [
      'New: convert a widget to another type. Open a widget\'s menu (⋮ or right-click) and choose "Convert to other widget type" to see the widget before and after, then pick the new type.',
      'Many pairs are supported, such as List ↔ Table, Checklist ↔ Conditions, Pool ↔ Progress clocks ↔ Spell slots and Inventory ↔ Codex ↔ Equipment.',
      'The dialog shows what carries over, including labels and formulas, and what does not. You can also pick which item to keep and make the widget taller to fit.',
            'List view: fixed Number display and XP & level widgets that were cut off, and Label widgets are now hidden.',
    ],
  },
  {
    version: '1.16.0',
    changes: [
      'Most widget content should now better adapt to the size of the widget. This should significantly reduce the amount of micro-adjustments need to avoid blank spaces and scrollbars.',
      'This might affect your character sheets slightly. Please provide feedback if this affects you negatively.',
      'Some widgets have a new option to disable this new behavior, called dynamic layout.',
      'In print mode, dragging the print area handles no longer pans the camera.',
      '3D dice now work with events: when an event rolls dice and the 3D dice option is on, each roll is shown on the table, one after the other.',
    ],
  },
  {
    version: '1.15.1',
    changes: [
      'Compendium: drag entries to reorder them, move them between sections, or drop a copy onto an Inventory, Equipment or Codex widget — and drag items from those widgets into the compendium to save them.',
            'Events: you can now delete an event from the Events section of a widget\'s settings, not only from the Events panel.',
    ],
  },
  {
    version: '1.15.0',
    changes: [
      'New Equipment widget: show what your character wears and carries. Place named slots (head, torso, hands, rings, amulet, boots and more) wherever you like and size them freely.',
      'Items work just like in the Inventory widget, with the same attributes, weight and encumbrance. Drag items between an Equipment widget and an Inventory widget to equip or unequip them.',
      'New Codex widget: an Inventory-style list for anything that is not carried gear, such as spells, talents, skills or enemy stat blocks. Same attributes and descriptions, without weight or quantity.',
      'New Compendium panel: keep reusable entries in sections (Gear, Spells, Feats and NPCs to start with; add, rename or delete your own). Pick them from "From compendium" when adding an item to a Codex, Inventory or Equipment widget. Export and import the whole compendium as a file or raw text to share it between characters.',
    ],
  },
  {
    version: '1.14.2',
    changes: [
      'Notes: the formatting toolbar is now larger, matching the table toolbar, and works on touch devices.',
      'Number Display: new option to show − and + buttons beside each number, to raise or lower it with one tap.',
    ],
  },
  {
    version: '1.14.1',
    changes: [
      'Expanded events: an event can now have several steps. Each step has an optional condition, the effects to run when it holds and, if you like, effects for when it does not. For example: roll a die, check the result, then deal damage or write "Miss".',
      'Name an effect\'s result to use it in later steps: a roll named attack is read as @event_attack_total. Choose per step whether a false condition skips just that step or stops the event, and collapse steps to keep long events tidy.',
      'An event can have no trigger and be run by hand or by another event. You can also save an unfinished event as a draft (it stays turned off) and come back to it.',
      'Dice results from events now open next to where you pressed. Timeline pop-ups stay twice as long and show their full text.',
      'Skill tree: a skill can now list alternative requirements. Under "Requires at least one of (OR)" in the editor, pick skills where any one of them is enough to unlock it.',
      'Initiative tracker: a participant can now have no dice at all. Leave the Dice field empty and only their bonus is used.',
    ],
  },
  {
    version: '1.14.0',
    changes: [
      'New Events panel (⚡ in the toolbar): make your sheet react on its own. WHEN something happens, optionally IF a condition holds, THEN do one or more things. For example: when Health drops below half, turn on Bloodied.',
      'Every widget offers its own triggers and effects, such as a value crossing a threshold, an item added, money spent or a dice roll. Triggers pass along what happened, like the roll total (@event_total) or the damage taken (@event_damage).',
      'An event can run other events, so one trigger can set off a whole chain.',
      'New Event button widget: put a button on your sheet that sets off events when pressed, like Second Wind or Rage.',
      'Write {[Second Wind]} in notes, lists, tables and other text to add a button there. Click it once to choose what it does; after that it runs its event.',
      'Events that fire are recorded in the timeline, and widget settings list the events that use the widget.',
      'New Events tutorial: set off events, follow a chain in the timeline, build an event that uses a roll and start events with buttons.',
    ],
  },
  {
    version: '1.13.0',
    changes: [
      'New Labels panel: see, search, edit, rename and delete every label on your character. Renaming updates the formulas that use it.',
      'Standalone labels: labels not tied to any widget, organized into your own sections. Use them in any formula.',
      'The Advanced Automations tutorial now covers the Labels panel.',
      'Notes: split your notes into tabs. Use + and − in the header to add or remove tabs, double-click a tab to rename it, and drag the tab bar to scroll through many tabs.',
      'Auto Stack now opens a dialog: pick an aspect ratio, a gap (even none) and whether touching widgets get attached, with a live preview. Per widget, keep its size, pin it to a position, let it shrink with a scrollbar or allow white space around it.',
    ],
  },
  {
    version: '1.12.2',
    changes: [
      'Table: fixed editing and selecting text in cells on touch devices.',
      'Workspace sync conflicts: simpler choices with a "Keep most recent" option and the date, time and character count of each version.',
      'Google Drive workspaces: smoother startup with a single sign-in and no more character switching while loading.',
    ],
  },
  {
    version: '1.12.1',
    changes: [
      'Resource Pool: a cleaner layout with bold names, symbols beside them and the counter on the right, more symbols to choose from, and options for symbol alignment and spacing.',
      'New Legacy section in the widget panel (collapsed by default) for the Legacy Deck of Cards.',
      'Table: importing from text should work a bit better.',
    ],
  },
  {
    version: '1.12.0',
    changes: [
      'New Calendar & clock widget (Time Management): track in-game time with real-world dates or your own units (e.g. 4 quarter days make a day, 10-day weeks, months of different lengths). Switch between Now, Year, Month, Week and Day views and click a month, week or day to jump to it. Advance or rewind time from a single Change time dialog with one-click quick steps (amounts can be formulas), a custom amount or an exact date, add notes on dates that show up on the timeline when reached, and expose the date and its parts as labels for formulas. It can move forward on each Initiative Tracker round and pass time in Temporary Effects.',
    ],
  },
  {
    version: '1.11.1',
    changes: [
      'Dice results look the same in every dice widget, with click-to-select rerolls and an optional overlay (always on for Step Dice, Mixed Fields and inline dice).',
      'Dice rolls (inline dice in text and the Dice Roller expression) can now use your labels and formulas for how many dice to roll, how many faces they have, and how many to keep. For example, {@level}d6 rolls one d6 per level.',
      'New Dice Pool option: show buttons directly on the widget to change the success threshold (off by default, enable it in the editor).',
      'New "Advanced Automations" tutorial: tour the formula editor and its commands, then use formulas and dice expressions in dice rollers and in text.',
      'Auto Stack got a major upgrade and is now actually usable.',
    ],
  },
  {
    version: '1.11.0',
    changes: [
      'New Threshold Track widget: a track of cells or a bar with named zones (and optional modifiers) that start at chosen values, for Doom, stress, sanity, wounds and similar.',
      'New XP & Level widget: track experience points against a table of levels (D&D 5e, Pathfinder 2e, even steps or your own) with a progress bar to the next level.',
      'New Skill Tree widget: skills that unlock in tiers once their prerequisites are taken, optionally paid for from a pool of points, with refunds and a timeline record.',
      'New Dice Pool widget: build a pool from named traits (attribute, skill, gear), add or remove extra dice, and roll it together. Count successes against a target (with optional botches) or take the highest die for tiered outcomes. Trait dice can come from formulas.',
      'The widget panel has a cleaner look: every widget has a preview, and saved templates now sit at the top in a collapsible section with previews of their own.',
      'Tables can now be filled in at once: paste a table copied from a PDF, spreadsheet or CSV in the Table editor\'s Import section, optionally let it assign columns by type, and drag words between cells to fix any mistakes.',
    ],
  },
  {
    version: '1.10.2',
    changes: [
      'Fields and Stats, Mixed Fields, Number Tracker and Step Dice have a new "Wrap item names" option in their editor.',
      'Dialogs now only close when the click starts outside them, not when a click started inside is released outside.',
      'The Switch widget and the Switch field of Mixed Fields can now be set by a formula (0 is off, anything else is on).',
    ],
  },
  {
    version: '1.10.1',
    changes: [
      'New "Hide attached edges" setting in the main menu: removes the visible line between attached widgets.',
      'The timeline panel can now be resized by dragging its left edge (or its top edge when it opens at the bottom on small screens). The size is remembered.',
      'New "Live pop-ups" toggle in the timeline panel: when on, new events briefly appear in the bottom right corner while the panel is closed.',
    ],
  },
  {
    version: '1.10.0',
    changes: [
      'Build mode is gone: arrange widgets directly on the sheet. On desktop, drag the grip on a widget\'s top edge to move it, drag its edges to resize it, and right-click or select it for its menu and attach buttons. On touch devices, long-press a widget to pick it up and drag it, or long-press and release to select it and open its menu.',
      'Right-click an empty spot on the sheet to pick a widget type from a menu and add it at that position.',
      'Resizing a widget no longer detaches all of its sides. Only the edges that moved are detached.',
      'Numbers in the Number Display widget look better when they have secondary numbers.',
      'Added 2 themes to the community themes.',
      'Added a preset for Umerica.',
    ],
  },
  {
    version: '1.9.0',
    changes: [
      'New Wallet widget: track coins with custom currencies and exchange rates (cp, sp, gp by default), add or spend money with automatic change, convert between currencies, and show the total in the currency of your choice. Transactions are recorded in the timeline.',
      'The formula editor now highlights exactly what is broken in a formula (unknown labels, unclosed parentheses, missing values, wrong function arguments, and more) and lists what is wrong.',
      'Mixed Fields widgets now have an alignment setting (left, center or right) in the editor that applies to all of their fields.',
      'Inventory items now show the name on its own line with the attributes below it, using the full width of the item card.',
      'Inventory items can now have an optional description with the same formatting as the notes widget (except font size). It is collapsed by default on the item card.',
      'The value dialogs of Progress Bar, Number Tracker, Number Display and Mixed Fields now have an "Add or Remove amount" button to add or subtract an amount from the current value.',
    ],
  },
  {
    version: '1.8.1',
    changes: [
      'Added columns to the widgets: Fields and Stats, Mixed Fields, Number Tracker, Resources Pool, List, Step Dice and Checklist.',
      'Few optimizations to improve performance on big sheets',
      'You can now drag and drop a character JSON file onto the character list to import it.',
      'Fixed table cells whose text starts with a number (like 1d8) being read as only that number in formulas, with values refreshing when a character is opened.',
      'Fixed the broken-formula warning appearing on table cells that return text.',
    ],
  },
  {
    version: '1.8.0',
    changes: [
      'Formulas can now output strings.',
      'Most strings can now use the {formula} syntax to change dynamically. Example: set the label @class to your class name, then use {@class} almost anywhere to show the class name.',
      'Fixed dragging to select text in an input or text box also panning the camera.',
      'Dice expressions now support common syntax to keep/drop highest/lowest (2d20kh to keep the highest of 2 d20s. You can also write 4d12dl2 to indicate roll 4d12 then drop the lowest 2).',
      'In Build mode, sheets can now be re-ordered by dragging them in the sheet dropdown menu.',
    ],
  },
  {
    version: '1.7.0',
    changes: [
      'Added new ways to make small, targeted edits to widgets without entering Build mode or opening the full widget editor.',
      'Inventory items can now have negative weight.',
      'Added the ability to overwrite initiative roll results in the initiative tracker.',
      'Moving the camera with a mouse is easier: camera panning can start over clickable elements.',
    ],
  },
  {
    version: '1.6.3',
    changes: [
      'Added new option to better control the layout of the number display widget',
    ],
  },
  {
    version: '1.6.2',
    changes: [
      'You can now select multiple cells from a table with Shift-click, or by clicking cells while the Edit Table button is active.',
      'Formatting applies to every selected cell.',
      'You can merge multiple cells together.',
      'Added an option to align the checkboxes in the checklist widget to the top of a multiline item.',
      'Added an option to automatically expand roll details in the dice roller and dice tray.',
      'Added more options to customize the header of each widget.',
    ],
  },
  {
    version: '1.6.1',
    changes: [
      'Revamped the roll table widget.',
      'Added the Pokemon TTRPG community preset.',
      'Added a quick add button for the spell slots widget',
      'Menus in mixed field widget can now be labeled and used in formulas (ex : if(@menu = "druid", 0, 1))',
    ],
  },
  {
    version: '1.6.0',
    changes: [
      'Added the Progress Clock widget.',
      'Added item quantities to the inventory widget, including the ability to split a stack into two stacks.',
      'Inventory item attributes can now be labeled for use in formulas.',
      'Added the Daggerheart preset to the community contributions.',
      'Added the ability to delete all timeline events from a given day.',
      'Added a slider to control the height of participants in the initiative tracker.',
      'Updated the Steampunk, High Magic, Necrotic, and Sci-Fi built-in themes.',
      'Fixed an issue that made progress bar widgets impossible to drag and move when the label was inline.',
      'Fixed an issue with the positioning of some widgets not perfectly aligning as they should.',
    ],
  },
  {
    version: '1.5.0',
    changes: [
      'Added workspaces. A workspace is like a directory where you store all your UCS data.',
      {
        text: 'There are three types of workspaces:',
        items: [
          'Browser: The default option. All data is stored in the browser cache. It is the easiest to set up, but your data may be lost if you clear the cache, and it is limited to that browser and device.',
          'Local workspace: Select a directory on your computer where your data is stored for a safer option that is still simple to use.',
          'Google Drive: Link your Google Drive and create a workspace there to access your characters from any device. Your data synchronizes automatically.',
        ],
      },
      'Greatly improved character sheet performance, especially when panning and zooming on older devices.',
      'Numbers in number tracker, number display and mixed fields widgets can be displayed with their + sign if they are positive (+5 instead of 5)',
      'Added temporary HP to the health bar widget',
    ],
  },
  {
    version: '1.4.4',
    changes: [
      'New formula editor',
      'You can now directly edit the min and max values of numbers in the Number Tracker, Number Display, and Mixed Fields widgets.',
      'Added D&D 5.5e preset in the community contributions',
    ],
  },
  {
    version: '1.4.3',
    changes: [
      'Fixed a few issues with the list view (multiple columns now fill the screen better, widgets can now be dropped in any position as expected, and some widgets were not properly displayed).',
      'Adjusted style consistency of many elements (mostly buttons and the inventory widget).',
      'You can keep interacting with your character sheet while the add widget panel is opened.',
      'You can drag and drop widgets directly into the character sheet.',
      'Added the attribute "Amount" to cards in the deck of cards widget to have several copies of the same card.',
    ],
  },
  {
    version: '1.4.2',
    changes: [
      'Fixed a few rendering and theme consistency issues.',
      'Added a few customization options, including rounded corners for tables, dice size in the dice tray, and size of number containers in the number display.',
      'Preview in editor windows now stays visible at all times on desktop.',
      'Sections in the editors are now collapsible.',
    ],
  },
  {
    version: '1.4.1',
    changes: [
      'Added options to hide the name and/or the edit button for the image widget',
      'Items in the inventory widget now better match themes.',
    ],
  },
  {
    version: '1.4.0',
    changes: [
      'Reworked all widget editors to be visually more consistent.',
      'Previews are now shown on the right side on desktop.',
      {
        text: 'Added several options throughout the app, including:',
        items: [
          'Vertical spacing sliders for Fields & Stats, Mixed Fields, and related widgets.',
          'Additional customization options for the Spell Slots widget.',
          'Several other small options and improvements.',
        ],
      },
      'Notes widget: Removed the toolbar at the top and replaced it with a contextual toolbar that appears only while typing.',
      'Dice roller and dice tray: Detailed results now appear in an overlay box so they no longer overflow the widget.',
      'Fixed multiple number inputs that prevented users from completely erasing the number before entering a new one.',
      'Fixed an issue with the new 3D cards causing a white screen of death.',
    ],
  },
  {
    version: '1.3.1',
    changes: [
      'Fixed an issue on touch devices where some buttons would never disappear.',
    ],
  },
  {
    version: '1.3.0',
    changes: [
      'Most widgets that contain text now support formulas. Write your formula in curly brackets; for example, {10 + @str} renders as 10 plus the value labeled @str.',
      'Added multiple customization options for the image widget.',
      'Fixed an issue causing the attachment buttons not to be displayed in build mode.',
    ],
  },
  {
    version: '1.2.0',
    changes: [
      'Exported characters now include their custom theme.',
      'Importing a character with a custom theme that is not in the library lets users choose whether to import and apply the custom theme as well.',
      'If they do not, the default theme now reflects whether the app is using the dark or light theme.',
      {
        text: 'Made several improvements to the theme selection panel:',
        items: [
          'Export and import as JSON',
          'Community themes are directly selectable from the theme panel',
          'Many small tweaks',
        ],
      },
    ],
  },
  {
    version: '1.1.1',
    changes: [
      'Fixed several issues related to the z-ordering of widgets (the logic that determines which widget is rendered on top of the others).',
      'Fixed several menus that were not using the correct corner radius.',
      'Added this changelog button',
    ],
  },
  {
    version: '1.1.0',
    changes: [
      'New Deck of Cards widget. Renders 3D cards with fancy animations.',
      'The old deck of cards widget was renamed "Legacy Deck of Cards".',
      'Option to remove the + and - buttons from the number tracker widget',
      {
        text: 'New community contributions:',
        items: [
          '[Preset] OVA: The Anime RPG by Nyest',
          '[Theme] OVA by Nyest',
          '[Theme] Icebreaker by Holypunk',
          '[Theme] Holypunk by Holypunk',
        ],
      },
    ],
  },
  {
    version: '1.0.0',
    changes: [
      'Added logo',
      'The app is now a PWA app that you can install on your device',
      'The camera view is stored for each character sheet. If you set up your view in canvas mode with a precise zoom level and switch characters or sheets, then return, it will be restored exactly as it was.',
      'Pop-up windows should no longer be hidden behind the virtual keyboard on touch devices (hopefully? Touch is annoying).',
      'Added optional secondary numbers to the number display widget. You can type in any number manually, or select automatic calculations of modifiers (example, an intelligence of 15 yields a +3 mod). These mods support labeling, so you can use them in formulas.',
      {
        text: 'You can now add dice roll buttons directly in the text of some widgets. For example, type "strength test {d20+@str}" and in play mode, it will render as a dice button you can click. Supported widgets:',
        items: ['List', 'Notes', 'Fields & Stats', 'Mixed Fields', 'Inventory', 'Table'],
      },
      'Fixed a few bugs with the initiative tracker',
    ],
  },
] as const;

const EXTERNAL_LINKS = [
  {
    label: 'Feedback',
    href: 'https://docs.google.com/forms/d/e/1FAIpQLScDC-2AnN7OXojo3C-6TdoOfpco1qLAhW7wbB93C4POC4y8KA/viewform?usp=dialog',
    eventName: 'external_feedback_opened',
    icon: <MessageIcon className="h-5 w-5" />,
  },
  {
    label: 'Reddit',
    href: 'https://www.reddit.com/r/UniversalCharSheet/',
    eventName: 'external_reddit_opened',
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <path d="M18 10.1c0-1-.8-1.8-1.8-1.7-.4 0-.9.2-1.2.5-1.4-.9-3-1.5-4.7-1.5l.8-3.8 2.6.6c0 .7.6 1.2 1.3 1.2.7 0 1.2-.6 1.2-1.3 0-.7-.6-1.2-1.3-1.2-.5 0-.9.3-1.1.7L11 2.9h-.2c-.1 0-.1.1-.1.2l-1 4.3C8 7.4 6.4 7.9 5 8.9c-.7-.7-1.8-.7-2.5 0s-.7 1.8 0 2.5c.1.1.3.3.5.3v.5c0 2.7 3.1 4.9 7 4.9s7-2.2 7-4.9v-.5c.6-.3 1-.9 1-1.6zM6 11.4c0-.7.6-1.2 1.2-1.2.7 0 1.2.6 1.2 1.2s-.6 1.2-1.2 1.2c-.7 0-1.2-.5-1.2-1.2zm7 3.3c-.9.6-1.9 1-3 .9-1.1 0-2.1-.3-3-.9-.1-.1-.1-.3 0-.5.1-.1.3-.1.4 0 .7.5 1.6.8 2.5.7.9.1 1.8-.2 2.5-.7.1-.1.3-.1.5 0s.2.3.1.5zm-.3-2.1c-.7 0-1.2-.6-1.2-1.2s.6-1.2 1.2-1.2c.7 0 1.2.6 1.2 1.2.1.7-.5 1.2-1.2 1.2z" />
      </svg>
    ),
  },
  {
    label: 'Donate',
    href: 'https://buymeacoffee.com/wackyweasel',
    eventName: 'external_donate_opened',
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
      </svg>
    ),
  },
] as const;

export default function ChangelogDialog({ darkMode, onClose, lastSeenVersion }: {
  darkMode: boolean;
  onClose: () => void;
  lastSeenVersion?: string | null;
}) {
  const recordTelemetryEvent = useTelemetryStore((state) => state.recordEvent);
  const [expandedVersions, setExpandedVersions] = useState<Record<string, boolean>>(() => (
    Object.fromEntries(getInitiallyExpandedVersions(CHANGELOG_ENTRIES.map((entry) => entry.version), lastSeenVersion).map((version) => [version, true]))
  ));

  return (
    <>
      <div
        data-touch-camera-ignore="true"
        className="fixed inset-0 z-50 bg-black/50 animate-fade-in"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="changelog-title"
        className={`fixed left-1/2 top-1/2 z-50 max-h-[calc(100vh-1.5rem)] w-[calc(100%-1.5rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-theme p-5 shadow-theme animate-fade-in sm:p-6 ${
          darkMode
            ? 'border border-white/30 bg-black text-white'
            : 'border-[length:var(--border-width)] border-theme-border bg-theme-paper text-theme-ink'
        }`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4">
          <h2 id="changelog-title" className="font-heading text-xl font-bold">Changelog</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close changelog"
            className={darkMode ? 'text-white/60 transition-colors hover:text-white' : 'text-theme-muted transition-colors hover:text-theme-ink'}
          >
            <XIcon className="h-6 w-6" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2">
          {EXTERNAL_LINKS.map((link) => (
            <a
              key={link.label}
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => recordTelemetryEvent({
                eventName: link.eventName,
                category: 'app',
                source: 'changelog_dialog',
              })}
              className={`flex h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-button px-1 font-body text-[10px] transition-colors active:translate-y-px sm:h-10 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm ${
                darkMode
                  ? 'text-white border border-white/30 bg-black hover:bg-white/10'
                  : 'text-theme-ink border-[length:var(--border-width)] border-theme-border bg-theme-paper hover:bg-theme-accent hover:text-theme-paper'
              }`}
            >
              {link.icon}
              <span>{link.label}</span>
            </a>
          ))}
        </div>

        <div className="mt-5 space-y-6">
          {CHANGELOG_ENTRIES.map((entry) => {
            const isExpanded = expandedVersions[entry.version] ?? false;
            const contentId = `changelog-version-${entry.version.replace(/\./g, '-')}`;

            return (
              <section key={entry.version}>
                <button
                  type="button"
                  onClick={() => setExpandedVersions((expanded) => ({
                    ...expanded,
                    [entry.version]: !isExpanded,
                  }))}
                  aria-expanded={isExpanded}
                  aria-controls={contentId}
                  className={`group flex w-full items-center justify-between border-b-[length:var(--border-width)] pb-2 text-left font-heading text-base font-bold ${
                    darkMode ? 'border-white/30 text-white' : 'border-theme-border text-theme-ink'
                  }`}
                >
                  <span>{entry.version}</span>
                  {isExpanded ? (
                    <ChevronUpIcon className="h-4 w-4" />
                  ) : (
                    <ChevronDownIcon className="h-4 w-4" />
                  )}
                </button>
                {isExpanded && (
                  <ul id={contentId} className={`mt-2 list-disc space-y-2 pl-5 font-body text-sm leading-relaxed ${darkMode ? 'text-white/75' : 'text-theme-muted'}`}>
                    {entry.changes.map((change, index) => (
                      typeof change === 'string' ? (
                        <li key={`${entry.version}-${index}`}>{change}</li>
                      ) : (
                        <li key={`${entry.version}-${index}`}>
                          {change.text}
                          <ul className="mt-2 list-disc space-y-1 pl-5">
                            {change.items.map((item) => (
                              <li key={item}>{item}</li>
                            ))}
                          </ul>
                        </li>
                      )
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}
