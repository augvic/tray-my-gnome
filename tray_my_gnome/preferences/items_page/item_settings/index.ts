import type Gio from 'gi://Gio';

import {
    EMPTY_OVERRIDE, type ItemKind, type ItemOverride, type KnownItem, type OverridesCodec, type StyleOverrides,
    type StyleProperty, type StyleValue,
} from '../../../configuration/index.js';

const WATCHED_KEYS = new Set(['known-items', 'item-order', 'item-overrides', 'follow-text-color']);

/**
 * ItemSettings — reads and changes what the user set for individual
 * icons: their order, visibility, replacement icon and style overrides.
 */
export class ItemSettings {
    constructor(
        private readonly settings: Gio.Settings,
        private readonly codec: OverridesCodec,
    ) {}

    /** Every known icon of one kind, in the order the tray shows them. */
    items(kind: ItemKind): KnownItem[] {
        return this.allItems().filter(item => item.kind === kind);
    }

    private allItems(): KnownItem[] {
        const known = this.codec.parseKnownItems(this.settings.get_string('known-items'));
        const order = this.settings.get_strv('item-order');
        const rank = (item: KnownItem): number => {
            const position = order.indexOf(item.key);
            return position < 0 ? order.length : position;
        };
        return known
            .map((item, arrival) => ({ item, arrival }))
            .sort((a, b) => rank(a.item) - rank(b.item) || a.arrival - b.arrival)
            .map(entry => entry.item);
    }

    find(key: string): KnownItem | null {
        return this.allItems().find(item => item.key === key) ?? null;
    }

    override(key: string): ItemOverride {
        return this.overrides().get(key) ?? EMPTY_OVERRIDE;
    }

    /** Whether every icon takes the top bar's text color, in place of its own colors. */
    get followsTextColor(): boolean {
        return this.settings.get_boolean('follow-text-color');
    }

    /** Moves a tray icon one place earlier (-1) or later (+1), fixing the order of all of them. */
    move(key: string, offset: -1 | 1): void {
        const keys = this.items('tray').map(item => item.key);
        const from = keys.indexOf(key);
        const to = from + offset;
        if (from < 0 || to < 0 || to >= keys.length)
            return;
        [keys[from], keys[to]] = [keys[to] ?? key, key];
        this.settings.set_strv('item-order', keys);
    }

    setHidden(key: string, hidden: boolean): void {
        this.update(key, override => ({ ...override, hidden }));
    }

    setIconName(key: string, iconName: string): void {
        this.update(key, override => ({ ...override, iconName: iconName.trim() }));
    }

    setStyle(key: string, property: StyleProperty, value: StyleValue): void {
        const valid = this.codec.validate(property, value);
        if (valid === null)
            return;
        this.update(key, override => ({ ...override, style: { ...override.style, [property]: valid } }));
    }

    resetStyle(key: string, property: StyleProperty): void {
        this.update(key, override => {
            const style: StyleOverrides = { ...override.style };
            delete style[property];
            return { ...override, style };
        });
    }

    resetAll(key: string): void {
        this.update(key, () => EMPTY_OVERRIDE);
    }

    /** Every icon back to its default look, shown and in arrival order; the shared settings too. */
    restoreDefaults(): void {
        for (const key of ['item-overrides', 'item-order', 'icon-spacing', 'edge-padding', 'highlight-radius', 'follow-text-color'])
            this.settings.reset(key);
    }


    watch(listener: () => void): () => void {
        const id = this.settings.connect('changed', (_settings: Gio.Settings, key: string) => {
            if (WATCHED_KEYS.has(key))
                listener();
        });
        return () => this.settings.disconnect(id);
    }

    private update(key: string, change: (override: ItemOverride) => ItemOverride): void {
        const overrides = this.overrides();
        overrides.set(key, change(overrides.get(key) ?? EMPTY_OVERRIDE));
        this.settings.set_string('item-overrides', this.codec.formatOverrides(overrides));
    }

    private overrides(): Map<string, ItemOverride> {
        return this.codec.parseOverrides(this.settings.get_string('item-overrides'));
    }
}
