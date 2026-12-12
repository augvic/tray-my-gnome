export const TINT_MODES = ['multiply', 'solid', 'shapes'] as const;
export type TintMode = (typeof TINT_MODES)[number];

/** How one icon looks: every field has a global value and may be overridden per icon. */
export interface IconStyle {
    readonly iconSize: number;
    readonly paddingHorizontal: number;
    readonly paddingVertical: number;
    readonly opacity: number;
    readonly hueShift: number;
    readonly saturation: number;
    readonly brightness: number;
    readonly contrast: number;
    readonly tintColor: string;
    readonly tintStrength: number;
    readonly tintMode: TintMode;
    readonly invert: boolean;
    /** Color of the icon's frame background. */
    readonly backgroundColor: string;
    /** 0: no background of our own (the owner's stays, e.g. the orange screen sharing pill). */
    readonly backgroundOpacity: number;
    /**
     * Black or white, whichever stands out on the top bar's current color;
     * takes the place of the icon and background colors while on.
     */
    readonly monochrome: boolean;
    /**
     * The icon in the top bar's text color (the one symbolic icons take),
     * keeping the shapes drawn inside it; takes the place of the icon colors while on.
     */
    readonly followTextColor: boolean;
}

export type StyleProperty = keyof IconStyle;

interface NumberField {
    readonly kind: 'int' | 'double';
    readonly min: number;
    readonly max: number;
}
interface ColorField {
    readonly kind: 'color';
}
interface ChoiceField {
    readonly kind: 'choice';
    readonly choices: readonly string[];
}
interface BooleanField {
    readonly kind: 'boolean';
}
export type StyleField = NumberField | ColorField | ChoiceField | BooleanField;

/** Each style property and the values it accepts. */
export const STYLE_FIELDS: { readonly [P in StyleProperty]: StyleField } = {
    iconSize: { kind: 'int', min: 8, max: 64 },
    paddingHorizontal: { kind: 'int', min: 0, max: 64 },
    paddingVertical: { kind: 'int', min: 0, max: 32 },
    opacity: { kind: 'double', min: 0.05, max: 1 },
    hueShift: { kind: 'double', min: -180, max: 180 },
    saturation: { kind: 'double', min: 0, max: 3 },
    brightness: { kind: 'double', min: -1, max: 1 },
    contrast: { kind: 'double', min: 0, max: 3 },
    tintColor: { kind: 'color' },
    tintStrength: { kind: 'double', min: 0, max: 1 },
    tintMode: { kind: 'choice', choices: TINT_MODES },
    invert: { kind: 'boolean' },
    backgroundColor: { kind: 'color' },
    backgroundOpacity: { kind: 'double', min: 0, max: 1 },
    monochrome: { kind: 'boolean' },
    followTextColor: { kind: 'boolean' },
};

export const STYLE_PROPERTIES = Object.keys(STYLE_FIELDS) as StyleProperty[];

/** How a tray icon looks until the user sets something else for it (colors untouched). */
export const DEFAULT_STYLE: IconStyle = {
    iconSize: 16,
    paddingHorizontal: 6,
    paddingVertical: 4,
    opacity: 1,
    hueShift: 0,
    saturation: 1,
    brightness: 0,
    contrast: 1,
    tintColor: '#3584e4',
    tintStrength: 0,
    tintMode: 'multiply',
    invert: false,
    backgroundColor: '#3584e4',
    backgroundOpacity: 0,
    monochrome: false,
    followTextColor: false,
};

/** A "#rrggbb" color with an opacity, as CSS. */
export function cssColor(hex: string, alpha: number): string {
    const channel = (offset: number): number => parseInt(hex.slice(offset, offset + 2), 16) || 0;
    return `rgba(${channel(1)}, ${channel(3)}, ${channel(5)}, ${Math.round(alpha * 1000) / 1000})`;
}

export type StyleValue = number | string | boolean;
export type StyleOverrides = { -readonly [P in StyleProperty]?: IconStyle[P] };

/** What the user changed for one icon; anything absent follows the global settings. */
export interface ItemOverride {
    readonly hidden: boolean;
    /** A theme icon name shown instead of the app's own icon ('' = the app's icon). */
    readonly iconName: string;
    readonly style: StyleOverrides;
}

export const ITEM_KINDS = ['tray', 'panel'] as const;
/** tray: an app's tray icon (shown by this extension); panel: an icon of the shell or another extension. */
export type ItemKind = (typeof ITEM_KINDS)[number];

/** An icon the shell has seen, as the preferences list it. */
export interface KnownItem {
    readonly key: string;
    readonly kind: ItemKind;
    readonly title: string;
    /** A theme icon name or an absolute image path to preview the icon with ('' = none). */
    readonly icon: string;
}

export const EMPTY_OVERRIDE: ItemOverride = { hidden: false, iconName: '', style: {} };

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/**
 * OverridesCodec — reads and writes the JSON the per-icon settings are
 * stored as, dropping whatever is malformed or out of range instead of
 * trusting a value that may have been edited by hand.
 */
export class OverridesCodec {
    parseOverrides(json: string): Map<string, ItemOverride> {
        const result = new Map<string, ItemOverride>();
        const root = this.parseJson(json);
        if (!this.isRecord(root))
            return result;
        for (const [key, value] of Object.entries(root)) {
            if (!this.isRecord(value))
                continue;
            result.set(key, {
                hidden: value['hidden'] === true,
                iconName: typeof value['iconName'] === 'string' ? value['iconName'] : '',
                style: this.parseStyle(value['style']),
            });
        }
        return result;
    }

    formatOverrides(overrides: ReadonlyMap<string, ItemOverride>): string {
        const root: Record<string, ItemOverride> = {};
        for (const [key, override] of overrides) {
            if (!this.isEmpty(override))
                root[key] = override;
        }
        return JSON.stringify(root);
    }

    parseKnownItems(json: string): KnownItem[] {
        const root = this.parseJson(json);
        if (!Array.isArray(root))
            return [];
        const items: KnownItem[] = [];
        for (const value of root) {
            if (!this.isRecord(value) || typeof value['key'] !== 'string' || value['key'] === '')
                continue;
            items.push({
                key: value['key'],
                kind: value['kind'] === 'panel' ? 'panel' : 'tray',
                title: typeof value['title'] === 'string' ? value['title'] : '',
                icon: typeof value['icon'] === 'string' ? value['icon'] : '',
            });
        }
        return items;
    }

    formatKnownItems(items: readonly KnownItem[]): string {
        return JSON.stringify(items);
    }

    /** The value if it is acceptable for `property`, otherwise null. */
    validate(property: StyleProperty, value: unknown): StyleValue | null {
        const field = STYLE_FIELDS[property];
        switch (field.kind) {
        case 'int':
        case 'double': {
            if (typeof value !== 'number' || !Number.isFinite(value))
                return null;
            const clamped = Math.min(field.max, Math.max(field.min, value));
            return field.kind === 'int' ? Math.round(clamped) : clamped;
        }
        case 'color':
            return typeof value === 'string' && COLOR_PATTERN.test(value) ? value.toLowerCase() : null;
        case 'choice':
            return typeof value === 'string' && field.choices.includes(value) ? value : null;
        case 'boolean':
            return typeof value === 'boolean' ? value : null;
        }
    }

    isEmpty(override: ItemOverride): boolean {
        return !override.hidden && override.iconName === '' && Object.keys(override.style).length === 0;
    }

    private parseStyle(value: unknown): StyleOverrides {
        const style: Record<string, StyleValue> = {};
        if (!this.isRecord(value))
            return style;
        for (const property of STYLE_PROPERTIES) {
            const valid = this.validate(property, value[property]);
            if (valid !== null)
                style[property] = valid;
        }
        return style as StyleOverrides;
    }

    private parseJson(json: string): unknown {
        try {
            return JSON.parse(json);
        } catch {
            return null;
        }
    }

    private isRecord(value: unknown): value is Record<string, unknown> {
        return typeof value === 'object' && value !== null && !Array.isArray(value);
    }
}
