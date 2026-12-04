import type Adw from 'gi://Adw';

import type { ItemsPage } from './items_page/index.js';

/** Narrowest the window gets; every text is checked to still fit at this width. */
const MIN_WIDTH = 400;

/** Preferences — the preferences window: a single page, the icons. */
export class Preferences {
    private page: Adw.PreferencesPage | null = null;

    constructor(private readonly items: ItemsPage) {}

    fill(window: Adw.PreferencesWindow): void {
        window.set_default_size(720, 780);
        window.set_size_request(MIN_WIDTH, -1);
        this.page = this.items.build(window);
        window.add(this.page);
    }

    /** Builds the page again, e.g. after the interface language changed. */
    rebuild(window: Adw.PreferencesWindow): void {
        while (window.pop_subpage())
            continue;
        if (this.page)
            window.remove(this.page);
        this.page = this.items.build(window);
        window.add(this.page);
    }
}

export { ConflictDetector } from './conflict_detector/index.js';
export { DefaultsReset } from './defaults_reset/index.js';
export { IconPreview } from './icon_preview/index.js';
export { ItemPage, ItemSettings, ItemsPage, ItemStyleStore, ScrollKeeper } from './items_page/index.js';
export { RowFactory } from './row_factory/index.js';
export { ColorPicker, StyleRows } from './style_rows/index.js';
