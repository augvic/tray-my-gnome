import Shell from 'gi://Shell';
import type St from 'gi://St';

import type { Logger } from '../logger/index.js';

export type LegacyIconListener = (icon: Shell.TrayIcon) => void;

/**
 * LegacyTray — the old X11 system tray (XEmbed), still used by X11 apps
 * under Xwayland and by Electron/GTK apps that found no StatusNotifier
 * watcher when they started. GNOME Shell's TrayManager embeds their icons;
 * this component hands each one over while it lives.
 */
export class LegacyTray {
    private manager: Shell.TrayManager | null = null;
    private readonly addedListeners: LegacyIconListener[] = [];
    private readonly removedListeners: LegacyIconListener[] = [];
    private readonly icons = new Set<Shell.TrayIcon>();

    constructor(
        /** The widget whose background the icons are painted over (the top bar). */
        private readonly themeWidget: St.Widget,
        private readonly logger: Logger,
    ) {}

    onIconAdded(listener: LegacyIconListener): void {
        this.addedListeners.push(listener);
    }

    onIconRemoved(listener: LegacyIconListener): void {
        this.removedListeners.push(listener);
    }

    setEnabled(enabled: boolean): void {
        if (enabled)
            this.start();
        else
            this.stop();
    }

    destroy(): void {
        this.stop();
        this.addedListeners.length = 0;
        this.removedListeners.length = 0;
    }

    private start(): void {
        if (this.manager)
            return;
        try {
            // Icons without transparency get painted over this color: match the top bar.
            const background = this.themeWidget.get_stage() ? this.themeWidget.get_theme_node().get_background_color() : null;
            const manager = background ? new Shell.TrayManager({ bg_color: background }) : new Shell.TrayManager();
            // The signal is typed as a plain actor; the shell only ever sends its TrayIcons.
            manager.connect('tray-icon-added', (_manager, icon) => this.add(icon as Shell.TrayIcon));
            manager.connect('tray-icon-removed', (_manager, icon) => this.remove(icon as Shell.TrayIcon));
            manager.manage_screen(this.themeWidget);
            this.manager = manager;
        } catch (error) {
            this.logger.error('Could not start the legacy (XEmbed) tray', error);
        }
    }

    private stop(): void {
        if (!this.manager)
            return;
        for (const icon of [...this.icons])
            this.remove(icon);
        this.manager.unmanage_screen();
        this.manager = null;
    }

    private add(icon: Shell.TrayIcon): void {
        this.icons.add(icon);
        this.logger.info(`Legacy tray icon added: ${icon.wm_class}`);
        for (const listener of this.addedListeners)
            listener(icon);
    }

    private remove(icon: Shell.TrayIcon): void {
        if (!this.icons.delete(icon))
            return;
        for (const listener of this.removedListeners)
            listener(icon);
    }
}
