import Adw from 'gi://Adw';
import type Gtk from 'gi://Gtk';

import type { ItemKind } from '../../../configuration/index.js';
import { _ } from '../../../translator/index.js';
import type { IconPreview } from '../../icon_preview/index.js';
import type { ItemSettings } from '../item_settings/index.js';
import { ItemRow } from './item_row/index.js';

/**
 * The rows of one group of the list. Rows are updated in place; they are
 * only added or removed when icons appear or go away.
 */
export class GroupRows {
    private rows: ItemRow[] = [];
    private placeholder: Adw.ActionRow | null = null;

    constructor(
        private readonly group: Adw.PreferencesGroup,
        private readonly kind: ItemKind,
        private readonly items: ItemSettings,
        private readonly preview: IconPreview,
        private readonly onOpen: (key: string, row: Gtk.Widget) => void,
    ) {}

    needsRebuild(): boolean {
        const count = this.items.items(this.kind).length;
        return count !== this.rows.length;
    }

    update(): void {
        const items = this.items.items(this.kind);
        if (items.length === 0) {
            this.clearRows();
            if (!this.placeholder) {
                this.placeholder = this.kind === 'tray'
                    ? new Adw.ActionRow({ title: _('No icons yet'), subtitle: _('Start an app that has a tray icon.') })
                    : new Adw.ActionRow({ title: _('No icons yet'), subtitle: _('They are listed once the extension is running.') });
                this.group.add(this.placeholder);
            }
            return;
        }
        if (this.placeholder) {
            this.group.remove(this.placeholder);
            this.placeholder = null;
        }
        if (items.length !== this.rows.length) {
            this.clearRows();
            this.rows = items.map(item => new ItemRow(item, this.items, this.preview, this.onOpen));
            for (const row of this.rows)
                this.group.add(row.row);
        }
        items.forEach((item, index) => this.rows[index]?.bind(item, index === 0, index === items.length - 1));
    }

    private clearRows(): void {
        for (const row of this.rows)
            this.group.remove(row.row);
        this.rows = [];
    }
}

export { ItemRow } from './item_row/index.js';
