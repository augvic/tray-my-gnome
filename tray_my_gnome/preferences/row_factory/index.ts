import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import { _ } from '../../translator/index.js';

/** Widest the chosen option gets beside a row's title before it wraps (in characters). */
const SELECTED_WIDTH_CHARS = 16;
/** Widest an option gets in the open drop-down before it wraps (in characters). */
const LIST_WIDTH_CHARS = 40;

export interface SpinRange {
    readonly min: number;
    readonly max: number;
    readonly step: number;
    readonly digits: number;
}

export interface ComboOption {
    readonly value: string;
    readonly label: string;
}

/**
 * RowFactory — builds the preference rows that are bound one-to-one to a
 * settings key, so every page declares *what* it shows, never *how*.
 */
export class RowFactory {
    constructor(private readonly settings: Gio.Settings) {}

    group(title: string, description: string, rows: readonly Gtk.Widget[]): Adw.PreferencesGroup {
        const group = new Adw.PreferencesGroup({ title, description });
        for (const row of rows)
            group.add(row);
        return group;
    }

    switchRow(key: string, title: string, subtitle = ''): Adw.SwitchRow {
        const row = new Adw.SwitchRow({ title, subtitle });
        this.settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
        this.addReset(row, () => this.settings.reset(key));
        return row;
    }

    /**
     * The arrow at the end of a row that puts its option back to the
     * default. Always there, in the same place, whatever the value.
     */
    addReset(row: Adw.ActionRow | Adw.EntryRow, reset: () => void): Gtk.Button {
        const button = new Gtk.Button({
            icon_name: 'edit-undo-symbolic',
            tooltip_text: _('Restore default'),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat', 'circular'],
        });
        button.update_property([Gtk.AccessibleProperty.LABEL], [_('Restore default')]);
        button.connect('clicked', reset);
        row.add_suffix(button);
        return button;
    }

    spinRow(key: string, title: string, subtitle: string, range: SpinRange): Adw.SpinRow {
        const row = Adw.SpinRow.new_with_range(range.min, range.max, range.step);
        row.set_title(title);
        row.set_subtitle(subtitle);
        row.set_digits(range.digits);
        this.settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
        this.addReset(row, () => this.settings.reset(key));
        return row;
    }

    comboRow(key: string, title: string, subtitle: string, options: readonly ComboOption[]): Adw.ComboRow {
        const row = new Adw.ComboRow({
            title,
            subtitle,
            model: Gtk.StringList.new(options.map(option => option.label)),
        });
        this.showWholeOptions(row);
        const sync = (): void => {
            const index = options.findIndex(option => option.value === this.settings.get_string(key));
            if (index >= 0 && row.get_selected() !== index)
                row.set_selected(index);
        };
        sync();
        row.connect('notify::selected', () => {
            const option = options[row.get_selected()];
            if (option && option.value !== this.settings.get_string(key))
                this.settings.set_string(key, option.value);
        });
        const id = this.settings.connect(`changed::${key}`, sync);
        row.connect('destroy', () => this.settings.disconnect(id));
        this.addReset(row, () => this.settings.reset(key));
        return row;
    }

    /**
     * libadwaita's own item labels stop at 20 characters and end in "…",
     * which cuts most option names in some languages: show them whole.
     */
    showWholeOptions(row: Adw.ComboRow): void {
        row.set_factory(this.selectedItemFactory());
        row.set_list_factory(this.listItemFactory(row));
    }

    /** The chosen option, beside the row's title: wraps onto more lines instead of being cut. */
    private selectedItemFactory(): Gtk.SignalListItemFactory {
        const factory = new Gtk.SignalListItemFactory();
        factory.connect('setup', (_factory, object) => {
            const item = object as Gtk.ListItem;
            item.set_child(new Gtk.Label({
                xalign: 1,
                justify: Gtk.Justification.RIGHT,
                wrap: true,
                wrap_mode: Pango.WrapMode.WORD,
                valign: Gtk.Align.CENTER,
            }));
        });
        factory.connect('bind', (_factory, object) => {
            const item = object as Gtk.ListItem;
            const label = item.get_child() as Gtk.Label;
            const text = RowFactory.text(item);
            label.set_label(text);
            // A fixed width: the row measures its height for the lines at this
            // width, so the label must never be squeezed narrower (into more
            // lines than the row has room for) when the window is narrow.
            const chars = Math.min(text.length, SELECTED_WIDTH_CHARS);
            label.set_width_chars(chars);
            label.set_max_width_chars(chars);
        });
        return factory;
    }

    /** The options in the drop-down: full text, and a check mark on the chosen one. */
    private listItemFactory(row: Adw.ComboRow): Gtk.SignalListItemFactory {
        const factory = new Gtk.SignalListItemFactory();
        const handlers = new Map<Gtk.ListItem, number>();
        factory.connect('setup', (_factory, object) => {
            const item = object as Gtk.ListItem;
            const box = new Gtk.Box({ spacing: 12 });
            box.append(new Gtk.Label({
                xalign: 0,
                hexpand: true,
                wrap: true,
                wrap_mode: Pango.WrapMode.WORD,
                max_width_chars: LIST_WIDTH_CHARS,
            }));
            box.append(new Gtk.Image({ icon_name: 'object-select-symbolic' }));
            item.set_child(box);
        });
        factory.connect('bind', (_factory, object) => {
            const item = object as Gtk.ListItem;
            const box = item.get_child() as Gtk.Box;
            (box.get_first_child() as Gtk.Label).set_label(RowFactory.text(item));
            const check = box.get_last_child() as Gtk.Image;
            const sync = (): void => check.set_opacity(row.get_selected_item() === item.get_item() ? 1 : 0);
            sync();
            handlers.set(item, row.connect('notify::selected-item', sync));
        });
        factory.connect('unbind', (_factory, object) => {
            const item = object as Gtk.ListItem;
            const id = handlers.get(item);
            if (id !== undefined)
                row.disconnect(id);
            handlers.delete(item);
        });
        return factory;
    }

    private static text(item: Gtk.ListItem): string {
        return (item.get_item() as Gtk.StringObject | null)?.get_string() ?? '';
    }
}
