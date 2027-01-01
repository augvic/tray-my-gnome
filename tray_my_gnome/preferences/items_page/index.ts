import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import { _ } from '../../translator/index.js';
import type { ConflictDetector } from '../conflict_detector/index.js';
import type { DefaultsReset } from '../defaults_reset/index.js';
import type { IconPreview } from '../icon_preview/index.js';
import type { ComboOption, RowFactory } from '../row_factory/index.js';
import type { ItemPage } from './item_page/index.js';
import { GroupRows } from './group_rows/index.js';
import type { ItemSettings } from './item_settings/index.js';
import type { ScrollKeeper } from './scroll_keeper/index.js';


/**
 * ItemsPage — the whole preferences window: the settings shared by every
 * icon (gap, corner radius, text color, restore defaults), then every icon seen in the
 * top bar: the tray's own icons (in tray order, movable) and the icons of
 * the system and other extensions. Open one to give it its own style.
 */
export class ItemsPage {
    constructor(
        private readonly items: ItemSettings,
        private readonly itemPage: ItemPage,
        private readonly preview: IconPreview,
        private readonly rowFactory: RowFactory,
        private readonly defaultsReset: DefaultsReset,
        private readonly conflicts: ConflictDetector,
        private readonly scroll: ScrollKeeper,
    ) {}

    build(window: Adw.PreferencesWindow): Adw.PreferencesPage {
        const page = new Adw.PreferencesPage({ title: _('Icons'), icon_name: 'view-grid-symbolic' });
        const warning = this.conflictGroup();
        if (warning)
            page.add(warning);
        for (const group of this.sharedGroups())
            page.add(group);
        const trayGroup = new Adw.PreferencesGroup({
            title: _('Tray icons'),
            description: _('Icons appear here once their app has shown them in the tray. Use the arrows to change their order.'),
        });
        const panelGroup = new Adw.PreferencesGroup({
            title: _('Other top bar icons'),
            description: _('Icons of the system and of other extensions. They stay where their owner put them; size, padding, colors and visibility can be changed.'),
        });
        page.add(trayGroup);
        page.add(panelGroup);

        const open = (key: string, row: Gtk.Widget): void => {
            this.scroll.remember(page);
            const subpage = this.itemPage.build(key);
            // Back on the list: where the user left it, focus on that row, no scrolling to the top.
            subpage.connect('hiding', () => this.scroll.freeze(page));
            subpage.connect('hidden', () => this.scroll.thaw(page, row));
            window.push_subpage(subpage);
        };
        const lists = [
            new GroupRows(trayGroup, 'tray', this.items, this.preview, open),
            new GroupRows(panelGroup, 'panel', this.items, this.preview, open),
        ];
        const fill = (): void => {
            // Only a new or a forgotten icon adds or removes rows; that is the one time the page may shift.
            const rebuilt = lists.map(list => list.needsRebuild());
            if (rebuilt.some(needed => needed))
                this.scroll.remember(page);
            for (const list of lists)
                list.update();
            if (rebuilt.some(needed => needed))
                this.scroll.restore(page);
        };
        fill();

        // Rebuilt after the change that caused it has finished (it may come from a click on a row).
        let pending = 0;
        const stop = this.items.watch(() => {
            if (pending)
                return;
            pending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                pending = 0;
                fill();
                return GLib.SOURCE_REMOVE;
            });
        });
        page.connect('destroy', () => {
            stop();
            if (pending)
                GLib.source_remove(pending);
        });
        return page;
    }

    /** Restore defaults (every icon), then the settings every icon shares. */
    private sharedGroups(): Adw.PreferencesGroup[] {
        const r = this.rowFactory;
        const settings = r.group(_('Global settings'), '', [
            r.comboRow('language', _('Interface language'), _('Applies right away'), this.languageOptions()),
            r.spinRow('icon-spacing', _('Gap between icons'),
                _('Between all top bar icons, in pixels, on top of each icon’s own padding'),
                { min: 0, max: 64, step: 1, digits: 0 }),
            r.spinRow('edge-padding', _('Padding at the bar’s ends'),
                _('Empty space between the left and right edges of the screen and the first and last icons, in pixels'),
                { min: 0, max: 64, step: 1, digits: 0 }),
            r.spinRow('highlight-radius', _('Highlight corner radius'),
                _('Of the highlight under the pointer, in pixels (99 = pill)'),
                { min: 0, max: 99, step: 1, digits: 0 }),
            r.switchRow('follow-text-color', _('Follow the system text color'),
                _('Paints every top bar icon in the color of the bar’s text, keeping the shapes drawn inside it. Icons with a background get it in the text color, with the icon in the bar’s color. Takes the place of each icon’s own colors.')),
        ]);
        const reset = new Adw.PreferencesGroup();
        reset.add(this.defaultsReset.build({
            heading: _('Restore every icon?'),
            body: _('Every icon goes back to how it looks by default, shown and in its original order, and the gap, the padding at the bar’s ends, the corner radius and the text color option go back to their default values. This cannot be undone.'),
            restore: () => this.items.restoreDefaults(),
        }));
        return [reset, settings];
    }

    /** Language names are written in their own language, so everyone can find theirs. */
    private languageOptions(): ComboOption[] {
        return [
            { value: '', label: _('System default') },
            { value: 'en', label: 'English' },
            { value: 'pt_BR', label: 'Português (Brasil)' },
            { value: 'pt', label: 'Português (Portugal)' },
            { value: 'es', label: 'Español' },
            { value: 'fr', label: 'Français' },
            { value: 'it', label: 'Italiano' },
            { value: 'ru', label: 'Русский' },
        ];
    }

    private conflictGroup(): Adw.PreferencesGroup | null {
        const conflicts = this.conflicts.enabledConflicts();
        if (conflicts.length === 0)
            return null;
        const group = new Adw.PreferencesGroup();
        const row = new Adw.ActionRow({
            title: _('Another tray extension is enabled'),
            subtitle: _('“AppIndicator and KStatusNotifierItem Support” keeps the tray icons for itself. Disable it to see them here.'),
        });
        row.add_prefix(new Gtk.Image({ icon_name: 'dialog-warning-symbolic' }));
        const button = new Gtk.Button({ label: _('Disable it'), valign: Gtk.Align.CENTER, css_classes: ['suggested-action'] });
        button.connect('clicked', () => {
            this.conflicts.disable(conflicts);
            group.set_visible(false);
        });
        row.add_suffix(button);
        group.add(row);
        return group;
    }
}

export { ItemPage, ItemStyleStore } from './item_page/index.js';
export { GroupRows, ItemRow } from './group_rows/index.js';
export { ItemSettings } from './item_settings/index.js';
export { ScrollKeeper } from './scroll_keeper/index.js';
