import { Character, CompendiumSection, CompendiumTokenConfig, InventoryItem, Widget } from '../types';

function stripTokenConfigImage(token: CompendiumTokenConfig | undefined): CompendiumTokenConfig | undefined {
  if (!token) return undefined;
  const { image: _image, ...rest } = token;
  return Object.keys(rest).length > 0 ? rest : undefined;
}

/** Removes user-uploaded images from a compendium or inventory item while keeping all stats and settings. */
export function stripInventoryItemImages(item: InventoryItem): InventoryItem {
  const { image: _image, token, ...rest } = item;
  const cleanedToken = stripTokenConfigImage(token);
  return {
    ...rest,
    ...(cleanedToken ? { token: cleanedToken } : {}),
  };
}

/** Removes user-uploaded images from a compendium section (entries and default token art). */
export function stripCompendiumSectionImages(section: CompendiumSection): CompendiumSection {
  const { defaultToken, items, ...rest } = section;
  const cleanedToken = stripTokenConfigImage(defaultToken);
  return {
    ...rest,
    items: items.map(stripInventoryItemImages),
    ...(cleanedToken ? { defaultToken: cleanedToken } : {}),
  };
}

/**
 * Creates a copy of a character without user-uploaded images
 * (IMAGE widgets, grid map backgrounds/tokens, inventory/codex item art, and compendium images).
 * This is used for telemetry, exports and gallery submissions.
 */
export function stripImages(character: Character): Character {
  return {
    ...character,
    ...(character.compendium ? { compendium: character.compendium.map(stripCompendiumSectionImages) } : {}),
    sheets: character.sheets.map(sheet => ({
      ...sheet,
      widgets: sheet.widgets.map(widget => stripWidgetImage(widget))
    }))
  };
}

export function stripWidgetImage(widget: Widget): Widget {
  if (widget.type === 'GRID_MAP') {
    const { gridMapTokens } = widget.data;
    return {
      ...widget,
      data: {
        ...widget.data,
        gridMapBackgroundImage: undefined,
        ...(gridMapTokens ? { gridMapTokens: gridMapTokens.map((token) => ({ ...token, image: undefined })) } : {}),
      },
    };
  }

  if (widget.type === 'IMAGE') {
    return {
      ...widget,
      data: {
        ...widget.data,
        imageUrl: undefined // Remove the image URL/base64 data
      }
    };
  }

  if ((widget.type === 'INVENTORY' || widget.type === 'INVENTORY_SLOTS' || widget.type === 'INVENTORY_GRID' || widget.type === 'COMPENDIUM') && widget.data.inventoryItems) {
    return {
      ...widget,
      data: {
        ...widget.data,
        inventoryItems: widget.data.inventoryItems.map(stripInventoryItemImages),
      },
    };
  }
  
  if (widget.type === 'SKILL_TREE' && widget.data.skillNodes?.some((node) => node.image)) {
    return {
      ...widget,
      data: {
        ...widget.data,
        skillNodes: widget.data.skillNodes.map(({ image: _image, ...node }) => node),
      },
    };
  }

  // For MAP_SKETCHER, we might have shapes with image data
  if (widget.type === 'MAP_SKETCHER' && widget.data.mapShapes) {
    return {
      ...widget,
      data: {
        ...widget.data,
        mapShapes: [] // Clear map data to avoid large payloads
      }
    };
  }
  
  return widget;
}
