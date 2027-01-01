import {
    DEFAULT_STYLE, EMPTY_OVERRIDE,
    type IconStyle, type ItemOverride, type OverridesCodec,
} from './overrides_codec/index.js';

export const TRAY_POSITIONS = ['left', 'center', 'right'] as const;
export type TrayPosition = (typeof TRAY_POSITIONS)[number];

export const LEFT_CLICK_ACTIONS = ['activate', 'menu'] as const;
export type LeftClickAction = (typeof LEFT_CLICK_ACTIONS)[number];

export const MIDDLE_CLICK_ACTIONS = ['secondary-activate', 'activate', 'menu', 'none'] as const;
export type MiddleClickAction = (typeof MIDDLE_CLICK_ACTIONS)[number];

/** A snapshot of every setting the shell side needs, read once per change. */
export interface TrayConfiguration {
    /** '' follows the system language. */
    readonly language: string;
    readonly position: TrayPosition;
    readonly index: number;
    readonly trayPadding: number;
    readonly iconSpacing: number;
    /** Empty space at both ends of the top bar. */
    readonly edgePadding: number;
    /**
     * Every icon in the top bar's text color, keeping the shapes drawn inside
     * it; takes the place of the icon and background colors while on.
     */
    readonly followTextColor: boolean;
    readonly showLabels: boolean;
    readonly hoverHighlight: boolean;
    readonly highlightRadius: number;
    readonly leftClickAction: LeftClickAction;
    readonly middleClickAction: MiddleClickAction;
    readonly scrollEnabled: boolean;
    readonly showPassiveItems: boolean;
    readonly legacyTrayEnabled: boolean;
    readonly itemOrder: readonly string[];
    readonly overrides: ReadonlyMap<string, ItemOverride>;
}

/** The subset of Gio.Settings this component reads (abstract contract). */
export interface SettingsSource {
    get_boolean(key: string): boolean;
    get_int(key: string): number;
    get_double(key: string): number;
    get_string(key: string): string;
    get_strv(key: string): string[];
    connect(signal: 'changed', callback: (source: SettingsSource, key: string) => void): number;
    disconnect(id: number): void;
}

/** Behavior that is not configurable: the tray's place and how it reacts. */
const BUILT_IN = {
    position: 'right',
    index: 1,
    trayPadding: 0,
    showLabels: true,
    hoverHighlight: true,
    leftClickAction: 'activate',
    middleClickAction: 'secondary-activate',
    scrollEnabled: true,
    showPassiveItems: true,
    legacyTrayEnabled: true,
} as const satisfies Partial<TrayConfiguration>;

export type ConfigurationListener = (configuration: TrayConfiguration, key: string) => void;

/**
 * Configuration — owns the extension's settings: reads them into a typed
 * snapshot, re-reads on every change and tells listeners what changed.
 * It also answers how one particular icon looks: the defaults merged
 * with what the user set for that icon.
 */
export class Configuration {
    private snapshot: TrayConfiguration;
    private readonly listeners: ConfigurationListener[] = [];
    private readonly changedId: number;

    constructor(
        private readonly settings: SettingsSource,
        private readonly codec: OverridesCodec,
    ) {
        this.snapshot = this.read();
        this.changedId = this.settings.connect('changed', (_source, key) => {
            // The shell writes this one itself; nothing on screen depends on it.
            if (key === 'known-items')
                return;
            this.snapshot = this.read();
            for (const listener of this.listeners)
                listener(this.snapshot, key);
        });
    }

    get current(): TrayConfiguration {
        return this.snapshot;
    }

    onChanged(listener: ConfigurationListener): void {
        this.listeners.push(listener);
    }

    overrideFor(key: string): ItemOverride {
        return this.snapshot.overrides.get(key) ?? EMPTY_OVERRIDE;
    }

    /** A tray icon's full style: the defaults, with whatever the user set for it. */
    styleFor(key: string): IconStyle {
        return { ...DEFAULT_STYLE, ...this.overrideFor(key).style };
    }

    /**
     * The style values to force on an icon of the shell or another
     * extension: only what the user set for it, the rest stays its owner's.
     */
    panelStyleFor(key: string): Partial<IconStyle> {
        return { ...this.overrideFor(key).style };
    }

    destroy(): void {
        this.settings.disconnect(this.changedId);
        this.listeners.length = 0;
    }

    private read(): TrayConfiguration {
        const s = this.settings;
        return {
            ...BUILT_IN,
            language: s.get_string('language'),
            iconSpacing: s.get_int('icon-spacing'),
            edgePadding: s.get_int('edge-padding'),
            followTextColor: s.get_boolean('follow-text-color'),
            highlightRadius: s.get_int('highlight-radius'),
            itemOrder: s.get_strv('item-order'),
            overrides: this.codec.parseOverrides(s.get_string('item-overrides')),
        };
    }
}

export {
    cssColor, DEFAULT_STYLE, EMPTY_OVERRIDE, ITEM_KINDS, OverridesCodec, STYLE_FIELDS, STYLE_PROPERTIES, TINT_MODES,
} from './overrides_codec/index.js';
export { SettingsMigration } from './settings_migration/index.js';
export type {
    IconStyle, ItemKind, ItemOverride, KnownItem, StyleField, StyleOverrides, StyleProperty, StyleValue, TintMode,
} from './overrides_codec/index.js';
