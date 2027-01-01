import Adw from 'gi://Adw';

import { _ } from '../../../translator/index.js';
import type { DefaultsReset } from '../../defaults_reset/index.js';
import type { IconPreview } from '../../icon_preview/index.js';
import type { RowFactory } from '../../row_factory/index.js';
import type { StyleRows } from '../../style_rows/index.js';
import type { ItemSettings } from '../item_settings/index.js';
import { ItemStyleStore } from './item_style_store/index.js';

/**
 * ItemPage — everything about one icon: whether it shows, which picture
 * it uses, and how it looks.
 */
export class ItemPage {
    constructor(
        private readonly items: ItemSettings,
        private readonly rows: StyleRows,
        private readonly rowFactory: RowFactory,
        private readonly preview: IconPreview,
        private readonly defaultsReset: DefaultsReset,
    ) {}

    build(key: string): Adw.NavigationPage {
        const item = this.items.find(key);
        const title = item?.title || key;
        const panel = item?.kind === 'panel';
        const page = new Adw.PreferencesPage();
        page.add(this.headerGroup(title, item?.icon ?? ''));
        page.add(this.resetGroup(title, key));
        const icon = this.iconGroup(key, panel);
        page.add(icon);
        const store = new ItemStyleStore(key, this.items);
        // A top bar button fills the bar's height: only its sides can be padded.
        for (const group of this.rows.build(store, icon, panel ? ['paddingVertical'] : []))
            page.add(group);

        const view = new Adw.ToolbarView({ content: page });
        view.add_top_bar(new Adw.HeaderBar());
        return new Adw.NavigationPage({ title, child: view });
    }

    private headerGroup(title: string, icon: string): Adw.PreferencesGroup {
        const group = new Adw.PreferencesGroup();
        const row = new Adw.ActionRow({ title });
        row.add_prefix(this.preview.image(icon, 32));
        group.add(row);
        return group;
    }

    /** Visibility and picture; the style rows add size, spacing and opacity after them. */
    private iconGroup(key: string, panel: boolean): Adw.PreferencesGroup {
        const group = new Adw.PreferencesGroup({ title: _('Icon') });

        const hidden = new Adw.SwitchRow({ title: _('Hide this icon'), active: this.items.override(key).hidden });
        hidden.connect('notify::active', () => {
            if (hidden.get_active() !== this.items.override(key).hidden)
                this.items.setHidden(key, hidden.get_active());
        });
        this.rowFactory.addReset(hidden, () => this.items.setHidden(key, false));
        group.add(hidden);

        const iconName = new Adw.EntryRow({
            title: _('Replacement icon'),
            text: this.items.override(key).iconName,
            show_apply_button: true,
        });
        iconName.connect('apply', () => this.items.setIconName(key, iconName.get_text()));
        this.rowFactory.addReset(iconName, () => this.items.setIconName(key, ''));
        // Other extensions draw their own icons: only tray icons can get another picture.
        if (!panel)
            group.add(iconName);

        const stop = this.items.watch(() => {
            const override = this.items.override(key);
            if (hidden.get_active() !== override.hidden)
                hidden.set_active(override.hidden);
            if (iconName.get_text() !== override.iconName)
                iconName.set_text(override.iconName);
        });
        group.connect('destroy', stop);
        return group;
    }

    private resetGroup(title: string, key: string): Adw.PreferencesGroup {
        const group = new Adw.PreferencesGroup();
        group.add(this.defaultsReset.build({
            heading: _('Restore this icon?'),
            body: _('“%s” goes back to how it looks by default and is shown again. This cannot be undone.').replace('%s', title),
            restore: () => this.items.resetAll(key),
        }));
        return group;
    }
}

export { ItemStyleStore } from './item_style_store/index.js';
