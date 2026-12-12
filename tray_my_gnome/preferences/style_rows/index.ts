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
    /** Calls `listener` after any value changed; returns a function that stops it. */
    watch(listener: () => void): () => void;
}

interface RowTexts {
    readonly title: string;
    readonly subtitle: string;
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

    build(store: StyleStore, excluded: readonly StyleProperty[] = []): Adw.PreferencesGroup[] {
        const rows = new Map<StyleProperty, BoundRow>();
        const group = (title: string, description: string, properties: StyleProperty[]): Adw.PreferencesGroup => {
            const result = new Adw.PreferencesGroup({ title, description });
            for (const property of properties.filter(candidate => !excluded.includes(candidate))) {
                const bound = this.row(store, property);
                rows.set(property, bound);
                result.add(bound.row);
            }
            return result;
        };

        const iconColor = group(_('Icon color'),
            _('Tint paints the icon in one color; the other filters adjust its own colors. The background is not affected.'),
            ['tintColor', 'tintStrength', 'tintMode', 'hueShift', 'saturation', 'brightness', 'contrast', 'invert']);
        const backgroundColor = group(_('Background color'),
            _('A color behind the icon, inside its frame. The highlight under the pointer is drawn over it.'),
            ['backgroundColor', 'backgroundOpacity']);
        const groups = [
            group(_('Size and spacing'), '', ['iconSize', 'paddingHorizontal', 'paddingVertical', 'opacity']),
            group('', '', ['monochrome', 'followTextColor']),
            iconColor,
            backgroundColor,
        ];

        const syncAll = (): void => {
            for (const bound of rows.values())
                bound.sync();
            // Black and white and the text color take the place of both color sections while on; they
            // come back as they were. Black and white wins over the text color.
            const monochrome = store.get('monochrome') === true;
            const followText = store.get('followTextColor') === true;
            iconColor.set_sensitive(!monochrome && !followText);
            backgroundColor.set_sensitive(!monochrome && !followText);
            rows.get('followTextColor')?.row.set_sensitive(!monochrome);
            rows.get('monochrome')?.row.set_sensitive(!followText || monochrome);
        };
        syncAll();
        const unwatch = store.watch(syncAll);
        groups[0]?.connect('destroy', unwatch);
        return groups;
    }

    private row(store: StyleStore, property: StyleProperty): BoundRow {
        const texts = this.texts(property);

        const field = STYLE_FIELDS[property];
        let bound: { row: Adw.PreferencesRow; sync: () => void };
        switch (field.kind) {
        case 'int':
            bound = this.spinRow(store, property, texts, field.min, field.max);
            break;
        case 'double':
            bound = this.sliderRow(store, property, texts, field.min, field.max);
            break;
        case 'color':
            bound = this.colorRow(store, property, texts);
            break;
        case 'choice':
            bound = this.choiceRow(store, property, texts, field.choices);
            break;
        case 'boolean':
            bound = this.switchRow(store, property, texts);
            break;
        }
        this.rowFactory.addReset(bound.row as Adw.ActionRow, () => store.reset(property));
        return bound;
    }

    private spinRow(store: StyleStore, property: StyleProperty, texts: RowTexts, min: number, max: number) {
        const row = Adw.SpinRow.new_with_range(min, max, 1);
        row.set_title(texts.title);
        row.set_subtitle(texts.subtitle);
        row.connect('notify::value', () => {
            if (row.get_value() !== store.get(property))
                store.set(property, row.get_value());
        });
        return { row, sync: () => row.set_value(store.get(property) as number) };
    }

    private sliderRow(store: StyleStore, property: StyleProperty, texts: RowTexts, min: number, max: number) {
        const row = new Adw.ActionRow({ title: texts.title, subtitle: texts.subtitle });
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

    private colorRow(store: StyleStore, property: StyleProperty, texts: RowTexts) {
        const row = new Adw.ActionRow({ title: texts.title, subtitle: texts.subtitle });
        const picker = this.colorPicker.create(store.get(property) as string, texts.title, hex => {
            if (hex !== store.get(property))
                store.set(property, hex);
        });
        row.add_suffix(picker.button);
        row.set_activatable_widget(picker.button);
        return { row, sync: () => picker.set(store.get(property) as string) };
    }

    private choiceRow(store: StyleStore, property: StyleProperty, texts: RowTexts, choices: readonly string[]) {
        const labels = choices.map(choice => this.choiceLabel(choice));
        const row = new Adw.ComboRow({ title: texts.title, subtitle: texts.subtitle, model: Gtk.StringList.new(labels) });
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

    private switchRow(store: StyleStore, property: StyleProperty, texts: RowTexts) {
        const row = new Adw.SwitchRow({ title: texts.title, subtitle: texts.subtitle });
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

    private texts(property: StyleProperty): RowTexts {
        switch (property) {
        case 'iconSize':
            return { title: _('Icon size'), subtitle: _('In pixels') };
        case 'paddingHorizontal':
            return { title: _('Horizontal padding'), subtitle: _('Space left and right of the icon, in pixels') };
        case 'paddingVertical':
            return { title: _('Vertical padding'), subtitle: _('Space above and below the icon, in pixels') };
        case 'opacity':
            return { title: _('Opacity'), subtitle: '' };
        case 'tintColor':
            return { title: _('Tint color'), subtitle: '' };
        case 'tintStrength':
            return { title: _('Tint strength'), subtitle: _('0 keeps the original colors, 1 applies the tint fully') };
        case 'tintMode':
            return {
                title: _('Tint mode'),
                subtitle: _('Keep shading multiplies the tint by the icon’s brightness; keep shapes paints the whole icon in the tint, with its darker parts fainter'),
            };
        case 'hueShift':
            return { title: _('Hue shift'), subtitle: _('Rotates every color around the color wheel, in degrees') };
        case 'saturation':
            return { title: _('Saturation'), subtitle: _('0 is grayscale, 1 is the original') };
        case 'brightness':
            return { title: _('Brightness'), subtitle: _('0 is the original') };
        case 'contrast':
            return { title: _('Contrast'), subtitle: _('1 is the original') };
        case 'invert':
            return { title: _('Invert colors'), subtitle: _('Useful for dark icons on a dark top bar') };
        case 'backgroundColor':
            return { title: _('Color'), subtitle: '' };
        case 'backgroundOpacity':
            return { title: _('Opacity'), subtitle: _('0 keeps the icon’s own background, like the orange of screen sharing') };
        case 'monochrome':
            return {
                title: _('Black and white'),
                subtitle: _('White on a dark top bar, black on a light one, following the bar’s color. Icons with a background get the opposite color behind them. Takes the place of the icon and background colors below.'),
            };
        case 'followTextColor':
            return {
                title: _('Follow the system text color'),
                subtitle: _('Paints the icon in the top bar’s text color, like the symbolic icons beside it, keeping the shapes drawn inside it. Icons with a background get it in the text color, with the icon in the bar’s color. Takes the place of the icon and background colors below.'),
            };
        }
    }
}

export { ColorPicker } from './color_picker/index.js';
