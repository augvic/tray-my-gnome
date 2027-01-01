import { DEFAULT_STYLE, type StyleProperty, type StyleValue } from '../../../../configuration/index.js';
import type { StyleStore } from '../../../style_rows/index.js';
import type { ItemSettings } from '../../item_settings/index.js';

/**
 * ItemStyleStore — one icon's style: its own value where the user set
 * one, the default everywhere else (for an icon of the system or another
 * extension, the default means "as its owner draws it").
 */
export class ItemStyleStore implements StyleStore {
    constructor(
        private readonly key: string,
        private readonly items: ItemSettings,
    ) {}

    get(property: StyleProperty): StyleValue {
        return this.items.override(this.key).style[property] ?? DEFAULT_STYLE[property];
    }

    get colorsReplaced(): boolean {
        return this.items.followsTextColor;
    }

    set(property: StyleProperty, value: StyleValue): void {
        this.items.setStyle(this.key, property, value);
        // Picking a color behind an icon that has no background yet: show it right away.
        if (property === 'backgroundColor' && this.get('backgroundOpacity') === 0)
            this.items.setStyle(this.key, 'backgroundOpacity', 1);
    }


    reset(property: StyleProperty): void {
        this.items.resetStyle(this.key, property);
    }


    watch(listener: () => void): () => void {
        return this.items.watch(listener);
    }
}
