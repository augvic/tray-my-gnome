import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {
    STYLE_FIELDS, type StyleProperty, type StyleValue,
} from '../../configuration/index.js';
import { _ } from '../../translator/index.js';
import type { RowFactory } from '../row_factory/index.js';
import type { ColorPicker } from './color_picker/index.js';

/**
 * Where the style values a page edits are kept: the global settings, or
 * one icon's overrides (abstract contract shared by both pages).
 */
export interface StyleStore {
    get(property: StyleProperty): StyleValue;
    set(property: StyleProperty, value: StyleValue): void;
    /** Back to the default value. */
    reset(property: StyleProperty): void;
    /** Whether the text color takes the place of the icon and background colors. */
    readonly colorsReplaced: boolean;
    /** Calls `listener` after any value changed; returns a function that stops it. */
    watch(listener: () => void): () => void;
}

/** Sliders show this many decimals, per property. */
const DIGITS: { readonly [P in StyleProperty]?: number } = { hueShift: 0 };
const STEPS: { readonly [P in StyleProperty]?: number } = { hueShift: 1, opacity: 0.05, backgroundOpacity: 0.05 };

/** One row and how to show the store's current value in it. */
interface BoundRow {
    readonly row: Adw.PreferencesRow;
    readonly sync: () => void;
}

/**
 * StyleRows — the rows that edit an icon style (size, spacing, colors),
 * whatever store holds the values (each icon's page).
 */
export class StyleRows {
    constructor(
        private readonly rowFactory: RowFactory,
        private readonly colorPicker: ColorPicker,
    ) {}

    /** Adds the size, spacing and opacity rows to the page's `icon` group; returns the color groups that go after it. */
    build(store: StyleStore, icon: Adw.PreferencesGroup, excluded: readonly StyleProperty[] = []): Adw.PreferencesGroup[] {
        const rows = new Map<StyleProperty, BoundRow>();
        const fill = (group: Adw.PreferencesGroup, properties: StyleProperty[]): Adw.PreferencesGroup => {
            for (const property of properties.filter(candidate => !excluded.includes(candidate))) {
                const bound = this.row(store, property);
                rows.set(property, bound);
                group.add(bound.row);
            }
            return group;
        };

        fill(icon, ['iconSize', 'paddingHorizontal', 'paddingVertical', 'opacity']);
        const iconColor = fill(new Adw.PreferencesGroup({ title: _('Icon color') }), ['tintColor', 'tintStrength', 'tintMode', 'hueShift', 'saturation', 'brightness', 'contrast', 'invert']);
        const backgroundColor = fill(new Adw.PreferencesGroup({ title: _('Background color') }), ['backgroundColor', 'backgroundOpacity']);

        const syncAll = (): void => {
            for (const bound of rows.values())
                bound.sync();
            // The text color takes the place of both color sections while on; they come back as they were.
            const replaced = store.colorsReplaced;
            iconColor.set_sensitive(!replaced);
            backgroundColor.set_sensitive(!replaced);
        };
        syncAll();
        const unwatch = store.watch(syncAll);
        icon.connect('destroy', unwatch);
        return [iconColor, backgroundColor];
    }

    private row(store: StyleStore, property: StyleProperty): BoundRow {
        const title = this.title(property);

        const field = STYLE_FIELDS[property];
        let bound: { row: Adw.PreferencesRow; sync: () => void };
        switch (field.kind) {
        case 'int':
            bound = this.spinRow(store, property, title, field.min, field.max);
            break;
        case 'double':
            bound = this.sliderRow(store, property, title, field.min, field.max);
            break;
        case 'color':
            bound = this.colorRow(store, property, title);
            break;
        case 'choice':
            bound = this.choiceRow(store, property, title, field.choices);
            break;
        case 'boolean':
            bound = this.switchRow(store, property, title);
            break;
        }
        this.rowFactory.addReset(bound.row as Adw.ActionRow, () => store.reset(property));
        return bound;
    }

    private spinRow(store: StyleStore, property: StyleProperty, title: string, min: number, max: number) {
        const row = Adw.SpinRow.new_with_range(min, max, 1);
        row.set_title(title);
        row.connect('notify::value', () => {
            if (row.get_value() !== store.get(property))
                store.set(property, row.get_value());
        });
        return { row, sync: () => row.set_value(store.get(property) as number) };
    }

    private sliderRow(store: StyleStore, property: StyleProperty, title: string, min: number, max: number) {
        const row = new Adw.ActionRow({ title });
        const step = STEPS[property] ?? 0.05;
        const scale = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, min, max, step);
        scale.set_digits(DIGITS[property] ?? 2);
        scale.set_draw_value(true);
        scale.set_value_pos(Gtk.PositionType.LEFT);
        scale.set_hexpand(true);
        scale.set_size_request(220, -1);
        scale.set_valign(Gtk.Align.CENTER);
        row.add_suffix(scale);
        scale.connect('value-changed', () => {
            const value = Math.round(scale.get_value() / step) * step;
            if (Math.abs(value - (store.get(property) as number)) > 1e-9)
                store.set(property, value);
        });
        return { row, sync: () => scale.set_value(store.get(property) as number) };
    }

    private colorRow(store: StyleStore, property: StyleProperty, title: string) {
        const row = new Adw.ActionRow({ title });
        const picker = this.colorPicker.create(store.get(property) as string, title, hex => {
            if (hex !== store.get(property))
                store.set(property, hex);
        });
        row.add_suffix(picker.button);
        row.set_activatable_widget(picker.button);
        return { row, sync: () => picker.set(store.get(property) as string) };
    }

    private choiceRow(store: StyleStore, property: StyleProperty, title: string, choices: readonly string[]) {
        const labels = choices.map(choice => this.choiceLabel(choice));
        const row = new Adw.ComboRow({ title, model: Gtk.StringList.new(labels) });
        this.rowFactory.showWholeOptions(row);
        row.connect('notify::selected', () => {
            const choice = choices[row.get_selected()];
            if (choice !== undefined && choice !== store.get(property))
                store.set(property, choice);
        });
        return {
            row,
            sync: () => {
                const index = choices.indexOf(store.get(property) as string);
                if (index >= 0 && row.get_selected() !== index)
                    row.set_selected(index);
            },
        };
    }

    private switchRow(store: StyleStore, property: StyleProperty, title: string) {
        const row = new Adw.SwitchRow({ title });
        row.connect('notify::active', () => {
            if (row.get_active() !== store.get(property))
                store.set(property, row.get_active());
        });
        return { row, sync: () => row.set_active(store.get(property) as boolean) };
    }


    private choiceLabel(choice: string): string {
        switch (choice) {
        case 'multiply':
            return _('Keep shading');
        case 'solid':
            return _('Solid color');
        case 'shapes':
            return _('Keep shapes');
        default:
            return choice;
        }
    }

    private title(property: StyleProperty): string {
        switch (property) {
        case 'iconSize':
            return _('Icon size');
        case 'paddingHorizontal':
            return _('Horizontal padding');
        case 'paddingVertical':
            return _('Vertical padding');
        case 'opacity':
            return _('Opacity');
        case 'tintColor':
            return _('Tint color');
        case 'tintStrength':
            return _('Tint strength');
        case 'tintMode':
            return _('Tint mode');
        case 'hueShift':
            return _('Hue shift');
        case 'saturation':
            return _('Saturation');
        case 'brightness':
            return _('Brightness');
        case 'contrast':
            return _('Contrast');
        case 'invert':
            return _('Invert colors');
        case 'backgroundColor':
            return _('Color');
        case 'backgroundOpacity':
            return _('Opacity');
        }
    }
}

export { ColorPicker } from './color_picker/index.js';
