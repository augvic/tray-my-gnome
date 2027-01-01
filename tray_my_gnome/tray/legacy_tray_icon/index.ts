import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';

import { textColorStyle, type BarTone } from '../../bar_tone/index.js';
import type { ColorFilter } from '../../color_filter/index.js';
import type { Configuration } from '../../configuration/index.js';
import type { ItemCatalog } from '../../item_catalog/index.js';
import type { IconPreview } from '../../status_notifier_watcher/index.js';
import type { FrameStyler } from '../frame_styler/index.js';

/**
 * LegacyTrayIcon — an old X11 (XEmbed) tray icon in the tray: the app
 * draws it itself, so it can be sized, spaced and recolored but has no
 * menu of ours; every click is handed to the app as is.
 */
export class LegacyTrayIcon {
    readonly actor: St.Bin;
    readonly id: string;
    readonly key: string;
    private readonly title: string;
    private readonly preview: IconPreview | null;
    /** The picture chosen by the user instead of the app's own (hidden until one is set). */
    private readonly replacement = new St.Icon({ x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER, visible: false });
    private readonly stack = new St.Widget({ layout_manager: new Clutter.BinLayout() });
    private destroyed = false;

    constructor(
        private readonly icon: Shell.TrayIcon,
        private readonly configuration: Configuration,
        private readonly catalog: ItemCatalog,
        private readonly frame: FrameStyler,
        private readonly colors: ColorFilter,
        private readonly tone: BarTone,
    ) {
        const wmClass = icon.wm_class || icon.title || 'x11-app';
        const app = Shell.AppSystem.get_default().lookup_desktop_wmclass(wmClass);
        this.id = `legacy:${wmClass}:${icon.pid}`;
        this.key = wmClass.toLowerCase();
        this.title = app?.get_name() ?? (icon.title || wmClass);
        this.preview = this.previewOf(app?.get_icon() ?? null);

        // The app's icon stays in place (transparent) under a replacement, so clicks still reach it.
        this.stack.add_child(icon);
        this.stack.add_child(this.replacement);
        this.actor = new St.Bin({
            child: this.stack,
            reactive: true,
            can_focus: true,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER,
            accessible_name: this.title,
        });
        this.frame.prepare(this.actor);
        icon.set({ x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER });
        this.actor.connect('button-press-event', () => {
            this.actor.add_style_pseudo_class('active');
            return Clutter.EVENT_PROPAGATE;
        });
        this.actor.connect('button-release-event', (_actor: St.Bin, event: Clutter.Event) => {
            this.actor.remove_style_pseudo_class('active');
            this.icon.click(event);
            return Clutter.EVENT_STOP;
        });
        this.actor.connect('leave-event', () => {
            this.actor.remove_style_pseudo_class('active');
            return Clutter.EVENT_PROPAGATE;
        });
        this.refresh();
    }

    holds(icon: Shell.TrayIcon): boolean {
        return this.icon === icon;
    }

    get wanted(): boolean {
        return !this.configuration.overrideFor(this.key).hidden;
    }

    refresh(): void {
        if (this.destroyed)
            return;
        const style = textColorStyle(this.configuration.current.followTextColor, this.configuration.styleFor(this.key), this.tone.current, false);
        const iconName = this.configuration.overrideFor(this.key).iconName;
        const scale = St.ThemeContext.get_for_stage(global.stage as Clutter.Stage).scale_factor;
        this.frame.apply(this.actor, this.configuration.current, style);
        this.icon.set_size(style.iconSize * scale, style.iconSize * scale);
        this.replacement.icon_size = style.iconSize;
        this.replacement.visible = iconName !== '';
        if (iconName !== '')
            this.replacement.gicon = Gio.ThemedIcon.new(iconName);
        const shown = iconName !== '' ? this.replacement : this.icon;
        const unused = iconName !== '' ? this.icon : this.replacement;
        shown.opacity = Math.round(style.opacity * 255);
        unused.opacity = 0;
        this.colors.apply(shown, style);
        this.colors.clear(unused);
        this.actor.visible = this.wanted;
        this.catalog.remember(this.key, this.title, this.preview);
    }

    destroy(): void {
        if (this.destroyed)
            return;
        this.destroyed = true;
        // The icon belongs to the shell's tray manager: give it back untouched.
        this.colors.clear(this.icon);
        this.icon.opacity = 255;
        this.stack.remove_child(this.icon);
        this.actor.destroy();
    }

    private previewOf(gicon: Gio.Icon | null): IconPreview | null {
        if (gicon instanceof Gio.ThemedIcon) {
            const name = gicon.get_names()[0];
            return name ? { kind: 'name', name } : null;
        }
        if (gicon instanceof Gio.FileIcon) {
            const path = gicon.get_file().get_path();
            return path ? { kind: 'file', path } : null;
        }
        return null;
    }
}
