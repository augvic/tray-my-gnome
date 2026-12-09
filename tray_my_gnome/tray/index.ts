import Clutter from 'gi://Clutter';
import type Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import type { BarTone } from '../bar_tone/index.js';
import type { ColorFilter } from '../color_filter/index.js';
import type { Configuration, TrayConfiguration, TrayPosition } from '../configuration/index.js';
import type { ItemCatalog } from '../item_catalog/index.js';
import type { StatusNotifierItem } from '../status_notifier_watcher/index.js';
import type { FrameStyler } from './frame_styler/index.js';
import { LegacyTrayIcon } from './legacy_tray_icon/index.js';
import { SettingsIcon, type PreferencesOpener } from './settings_icon/index.js';
import { TrayIcon, type MenuRenderer } from './tray_icon/index.js';

/** What the tray needs from any icon it holds (an app's StatusNotifier icon or a legacy X11 one). */
interface TrayEntry {
    readonly id: string;
    readonly key: string;
    readonly actor: Clutter.Actor;
    readonly wanted: boolean;
    refresh(): void;
    destroy(): void;
}

/** The top bar's three sections; private in the shell, so typed here. */
interface PanelBoxes {
    readonly _leftBox: St.BoxLayout;
    readonly _centerBox: St.BoxLayout;
    readonly _rightBox: St.BoxLayout;
}

/** Settings that change where the tray sits rather than how icons look. */
const PLACEMENT_KEYS = new Set(['tray-position', 'tray-index']);

/**
 * Tray — the container in the top bar: one panel item holding every
 * tray icon (StatusNotifier and legacy X11), placed and spaced as
 * configured, in the user's order.
 */
export class Tray {
    private readonly button: PanelMenu.Button;
    private readonly box: St.BoxLayout;
    private readonly icons = new Map<string, TrayEntry>();
    /** Arrival order of the icons: the order of those the user did not place. */
    private readonly arrivals = new Map<string, number>();
    private arrivalCounter = 0;

    constructor(
        private readonly configuration: Configuration,
        private readonly catalog: ItemCatalog,
        private readonly renderer: MenuRenderer,
        private readonly frame: FrameStyler,
        private readonly colors: ColorFilter,
        /** The top bar's light or dark look, for icons in black and white. */
        private readonly tone: BarTone,
        private readonly role: string,
        /** The extension's own icon (opens the preferences) and its picture. */
        private readonly opener: PreferencesOpener,
        private readonly settingsIconPath: string,
    ) {
        this.button = new PanelMenu.Button(0.5, 'Tray My GNOME', true);
        // The tray itself is only a frame: its icons take the clicks.
        this.button.reactive = false;
        this.button.can_focus = false;
        this.button.track_hover = false;
        this.box = new St.BoxLayout({ style_class: 'tray-my-gnome-box', y_align: Clutter.ActorAlign.FILL });
        this.button.add_child(this.box);
    }

    start(): void {
        const config = this.configuration.current;
        Main.panel.addToStatusArea(this.role, this.button, config.index, config.position);
        this.applyContainerStyle(config);
        this.insert(new SettingsIcon(this.settingsIconPath, this.opener, this.configuration, this.catalog, this.frame, this.colors, this.tone));
        this.updateVisibility();
    }

    add(item: StatusNotifierItem): void {
        if (this.icons.has(item.uniqueId))
            return;
        this.insert(new TrayIcon(item, this.configuration, this.catalog, this.renderer, Main.panel.menuManager,
            this.frame, this.colors, this.tone));
        item.onChanged(() => this.updateVisibility());
    }

    remove(item: StatusNotifierItem): void {
        this.removeById(item.uniqueId);
    }

    addLegacy(icon: Shell.TrayIcon): void {
        this.insert(new LegacyTrayIcon(icon, this.configuration, this.catalog, this.frame, this.colors, this.tone));
    }

    removeLegacy(icon: Shell.TrayIcon): void {
        const entry = [...this.icons.values()].find(candidate =>
            candidate instanceof LegacyTrayIcon && candidate.holds(icon));
        if (entry)
            this.removeById(entry.id);
    }

    applyConfiguration(config: TrayConfiguration, key: string): void {
        if (PLACEMENT_KEYS.has(key))
            this.move(config.position, config.index);
        this.applyContainerStyle(config);
        for (const icon of this.icons.values())
            icon.refresh();
        this.sort();
        this.updateVisibility();
    }

    /** Draws every icon again (e.g. the top bar turned light or dark). */
    restyle(): void {
        for (const icon of this.icons.values())
            icon.refresh();
    }

    private insert(entry: TrayEntry): void {
        if (this.icons.has(entry.id)) {
            entry.destroy();
            return;
        }
        this.icons.set(entry.id, entry);
        this.arrivals.set(entry.id, this.arrivalCounter++);
        this.box.add_child(entry.actor);
        this.sort();
        this.updateVisibility();
    }

    private removeById(id: string): void {
        const entry = this.icons.get(id);
        if (!entry)
            return;
        this.icons.delete(id);
        this.arrivals.delete(id);
        entry.destroy();
        this.updateVisibility();
    }

    destroy(): void {
        for (const icon of this.icons.values())
            icon.destroy();
        this.icons.clear();
        this.button.destroy();
    }

    private applyContainerStyle(config: TrayConfiguration): void {
        // Panel buttons ignore CSS padding: their sides come from these two theme lengths.
        this.button.set_style(
            `-natural-hpadding: ${config.trayPadding}px; -minimum-hpadding: ${config.trayPadding}px; border-left-width: 0px; border-right-width: 0px;`);
        this.box.set_style(`spacing: ${config.iconSpacing}px;`);
        // The new side padding only counts once the button is laid out again.
        this.button.queue_relayout();
    }

    private move(position: TrayPosition, index: number): void {
        const boxes = Main.panel as unknown as PanelBoxes;
        const target = position === 'left' ? boxes._leftBox : position === 'center' ? boxes._centerBox : boxes._rightBox;
        const container = this.button.container;
        container.get_parent()?.remove_child(container);
        target.insert_child_at_index(container, index < 0 ? target.get_n_children() : index);
    }

    /** Icons the user ordered come first, in that order; the rest keep their arrival order. */
    private sort(): void {
        const order = this.configuration.current.itemOrder;
        const rank = (icon: TrayEntry): [number, number] => {
            const position = order.indexOf(icon.key);
            return [position < 0 ? order.length : position, this.arrivals.get(icon.id) ?? 0];
        };
        const sorted = [...this.icons.values()].sort((a, b) => {
            const [orderA, arrivalA] = rank(a);
            const [orderB, arrivalB] = rank(b);
            return orderA - orderB || arrivalA - arrivalB;
        });
        sorted.forEach((icon, index) => this.box.set_child_at_index(icon.actor, index));
    }

    /** An empty tray takes no room in the top bar. */
    private updateVisibility(): void {
        const any = [...this.icons.values()].some(icon => icon.wanted);
        this.button.visible = any;
        this.button.container.visible = any;
    }
}

export { FrameStyler } from './frame_styler/index.js';
export { LegacyTrayIcon } from './legacy_tray_icon/index.js';
export { SettingsIcon } from './settings_icon/index.js';
export { MenuRenderer, TrayIcon } from './tray_icon/index.js';
