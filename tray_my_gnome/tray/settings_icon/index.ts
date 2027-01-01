import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import { textColorStyle, type BarTone } from '../../bar_tone/index.js';
import type { ColorFilter } from '../../color_filter/index.js';
import type { Configuration } from '../../configuration/index.js';
import type { ItemCatalog } from '../../item_catalog/index.js';
import type { FrameStyler } from '../frame_styler/index.js';

/** Whatever can open the extension's preferences window (the Extension itself). */
export interface PreferencesOpener {
    openPreferences(): void;
}

/** The key this icon's own settings (style, order, visibility) are stored under. */
export const SETTINGS_ICON_KEY = 'tray-my-gnome';
const TITLE = 'Tray My GNOME';

/**
 * SettingsIcon — the extension's own icon in the tray: a click opens the
 * preferences. It is styled, ordered and hidden like any other tray icon.
 */
export class SettingsIcon {
    readonly id = `${SETTINGS_ICON_KEY}:settings`;
    readonly key = SETTINGS_ICON_KEY;
    readonly actor: St.Button;
    private readonly icon: St.Icon;
    private readonly picture: Gio.Icon;
    private destroyed = false;

    constructor(
        private readonly iconPath: string,
        private readonly opener: PreferencesOpener,
        private readonly configuration: Configuration,
        private readonly catalog: ItemCatalog,
        private readonly frame: FrameStyler,
        private readonly colors: ColorFilter,
        private readonly tone: BarTone,
    ) {
        this.picture = Gio.FileIcon.new(Gio.File.new_for_path(iconPath));
        this.icon = new St.Icon({ gicon: this.picture, y_align: Clutter.ActorAlign.CENTER });
        this.actor = new St.Button({
            child: this.icon,
            reactive: true,
            can_focus: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
            accessible_name: TITLE,
        });
        this.frame.prepare(this.actor);
        this.actor.connect('clicked', () => this.opener.openPreferences());
        this.refresh();
    }

    get wanted(): boolean {
        return !this.configuration.overrideFor(this.key).hidden;
    }

    refresh(): void {
        if (this.destroyed)
            return;
        const style = textColorStyle(this.configuration.current.followTextColor, this.configuration.styleFor(this.key), this.tone.current, false);
        const iconName = this.configuration.overrideFor(this.key).iconName;
        this.frame.apply(this.actor, this.configuration.current, style);
        this.icon.icon_size = style.iconSize;
        this.icon.gicon = iconName !== '' ? Gio.ThemedIcon.new(iconName) : this.picture;
        this.icon.opacity = Math.round(style.opacity * 255);
        this.colors.apply(this.icon, style);
        this.actor.visible = this.wanted;
        this.catalog.remember(this.key, TITLE, { kind: 'file', path: this.iconPath });
    }

    destroy(): void {
        if (this.destroyed)
            return;
        this.destroyed = true;
        this.actor.destroy();
    }
}
