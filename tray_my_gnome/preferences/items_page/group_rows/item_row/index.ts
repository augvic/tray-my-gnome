import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import type { KnownItem } from '../../../../configuration/index.js';
import { _ } from '../../../../translator/index.js';
import type { IconPreview } from '../../../icon_preview/index.js';
import type { ItemSettings } from '../../item_settings/index.js';

/** Color of the "Custom style" mark on an icon the user changed (Adwaita's orange). */
const CUSTOM_COLOR = '#ff7800';
const PREVIEW_SIZE = 24;

/**
 * ItemRow — one icon in the list: picture, name, "Custom Style" mark,
 * order arrows (tray icons), visibility switch, and a way into its page.
 * A row is updated in place when the settings change, never rebuilt, so
 * the list (and its scroll position) stays still.
 */
export class ItemRow {
    readonly row: Adw.ActionRow;
    private readonly image = new Gtk.Image({ pixel_size: PREVIEW_SIZE });
    private readonly up: Gtk.Button;
    private readonly down: Gtk.Button;
    private readonly visible: Gtk.Switch;
    private item: KnownItem;
    private updating = false;

    constructor(
        item: KnownItem,
        private readonly items: ItemSettings,
        private readonly preview: IconPreview,
        onOpen: (key: string, row: Gtk.Widget) => void,
    ) {
        this.item = item;
        this.row = new Adw.ActionRow({ activatable: true });
        this.row.add_prefix(this.image);
        this.up = this.moveButton('go-up-symbolic', _('Move left'), -1);
        this.down = this.moveButton('go-down-symbolic', _('Move right'), 1);
        this.visible = new Gtk.Switch({ valign: Gtk.Align.CENTER, tooltip_text: _('Show in the top bar') });
        this.visible.connect('notify::active', () => {
            const hidden = !this.visible.get_active();
            if (!this.updating && hidden !== this.items.override(this.item.key).hidden)
                this.items.setHidden(this.item.key, hidden);
        });
        this.row.add_suffix(this.up);
        this.row.add_suffix(this.down);
        this.row.add_suffix(this.visible);
        this.row.add_suffix(new Gtk.Image({ icon_name: 'go-next-symbolic' }));
        this.row.connect('activated', () => onOpen(this.item.key, this.row));
    }

    /** Shows `item` (possibly another icon than before) at its place in the list. */
    bind(item: KnownItem, first: boolean, last: boolean): void {
        this.item = item;
        const override = this.items.override(item.key);
        const custom = Object.keys(override.style).length > 0 || override.iconName !== '';
        this.updating = true;
        this.row.set_title(GLib.markup_escape_text(item.title || item.key, -1));
        this.row.set_subtitle(custom
            ? `<span foreground="${CUSTOM_COLOR}">${GLib.markup_escape_text(_('Custom Style'), -1)}</span>` : '');
        this.preview.show(this.image, item.icon);
        if (override.hidden)
            this.row.add_css_class('dim-label');
        else
            this.row.remove_css_class('dim-label');
        const tray = item.kind === 'tray';
        this.up.set_visible(tray);
        this.down.set_visible(tray);
        this.up.set_sensitive(!first);
        this.down.set_sensitive(!last);
        this.visible.set_active(!override.hidden);
        this.updating = false;
    }

    private moveButton(icon: string, tooltip: string, offset: -1 | 1): Gtk.Button {
        const button = new Gtk.Button({ icon_name: icon, tooltip_text: tooltip, valign: Gtk.Align.CENTER, css_classes: ['flat'] });
        button.connect('clicked', () => this.items.move(this.item.key, offset));
        return button;
    }
}
