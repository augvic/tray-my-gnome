import Gio from 'gi://Gio';
import type St from 'gi://St';
import GLib from 'gi://GLib';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { BarTone } from './bar_tone/index.js';
import { ColorFilter } from './color_filter/index.js';
import { InkDetector } from './color_filter/ink_detector/index.js';
import { Configuration, OverridesCodec, SettingsMigration } from './configuration/index.js';
import { ItemCatalog } from './item_catalog/index.js';
import { LegacyTray } from './legacy_tray/index.js';
import { Logger } from './logger/index.js';
import { PanelLayout } from './panel_layout/index.js';
import { PanelStyler } from './panel_styler/index.js';
import { SessionBus } from './session_bus/index.js';
import { ItemDiscovery, StatusNotifierWatcher } from './status_notifier_watcher/index.js';
import { Translator, useTranslator } from './translator/index.js';
import { FrameStyler, MenuRenderer, Tray } from './tray/index.js';

/** Everything `enable()` builds, kept so `disable()` can take it apart in reverse. */
interface Runtime {
    readonly configuration: Configuration;
    readonly barTone: BarTone;
    readonly catalog: ItemCatalog;
    readonly tray: Tray;
    readonly panelStyler: PanelStyler;
    readonly panelLayout: PanelLayout;
    readonly legacyTray: LegacyTray;
    readonly watcher: StatusNotifierWatcher;
}

/**
 * Composition root of the shell runtime: the one place where every
 * component is constructed and wired, in dependency order.
 */
export default class TrayMyGnomeExtension extends Extension {
    private runtime: Runtime | null = null;

    override enable(): void {
        // Texts follow the user's language (locale/<lang>/LC_MESSAGES/tray-my-gnome.mo).
        this.initTranslations();

        // Configuration
        const logger = new Logger('tray-my-gnome');
        const settings = this.getSettings();
        const codec = new OverridesCodec();
        new SettingsMigration(settings, codec).run();
        const configuration = new Configuration(settings, codec);
        const translator = new Translator(`${this.path}/locale`, 'tray-my-gnome');
        translator.setLanguage(configuration.current.language);
        useTranslator(translator);

        // Infrastructure
        const bus = new SessionBus(Gio.DBus.session);
        const catalog = new ItemCatalog(settings, codec, `${GLib.get_user_cache_dir()}/tray-my-gnome/icons`, logger);
        const watcher = new StatusNotifierWatcher(bus, new ItemDiscovery(bus), logger);
        const legacyTray = new LegacyTray(Main.panel, logger);
        const colors = new ColorFilter(new InkDetector());
        const barTone = new BarTone(Main.panel,
            () => (Main.panel.statusArea as Record<string, unknown>)['quickSettings'] as St.Widget | undefined ?? null);

        // Adapters (top bar)
        const tray = new Tray(configuration, catalog, new MenuRenderer(), new FrameStyler(), colors, barTone, this.uuid,
            this, `${this.path}/icons/tray-my-gnome-symbolic.svg`);
        const panelStyler = new PanelStyler(configuration, catalog, colors, barTone, this.uuid, logger);
        const panelLayout = new PanelLayout();

        // Wiring
        watcher.onItemAdded(item => tray.add(item));
        watcher.onItemRemoved(item => tray.remove(item));
        legacyTray.onIconAdded(icon => tray.addLegacy(icon));
        legacyTray.onIconRemoved(icon => tray.removeLegacy(icon));
        configuration.onChanged((config, key) => {
            tray.applyConfiguration(config, key);
            panelStyler.applyConfiguration();
            panelLayout.setPadding(config.edgePadding);
            if (key === 'legacy-tray-enabled')
                legacyTray.setEnabled(config.legacyTrayEnabled);
            if (key === 'language') {
                translator.setLanguage(config.language);
                panelStyler.refreshTexts();
            }
        });
        // Icons in the text color follow the bar's look.
        barTone.onChanged(() => {
            tray.restyle();
            panelStyler.applyConfiguration();
        });
        barTone.start();
        tray.start();
        panelStyler.start();
        panelLayout.start(configuration.current.edgePadding);
        watcher.start();
        legacyTray.setEnabled(configuration.current.legacyTrayEnabled);

        this.runtime = { configuration, barTone, catalog, tray, panelStyler, panelLayout, legacyTray, watcher };
    }

    override disable(): void {
        const runtime = this.runtime;
        if (!runtime)
            return;
        runtime.watcher.destroy();
        runtime.legacyTray.destroy();
        runtime.panelLayout.destroy();
        runtime.panelStyler.destroy();
        runtime.tray.destroy();
        runtime.barTone.destroy();
        runtime.catalog.destroy();
        runtime.configuration.destroy();
        useTranslator(null);
        this.runtime = null;
    }
}
