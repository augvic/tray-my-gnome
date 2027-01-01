import type Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { textColorStyle, type BarTone } from '../bar_tone/index.js';
import type { ColorFilter } from '../color_filter/index.js';
import type { Configuration } from '../configuration/index.js';
import type { ItemCatalog } from '../item_catalog/index.js';
import type { Logger } from '../logger/index.js';
import { _ } from '../translator/index.js';
import { PanelItem, type PanelFrame, type PanelItemKind } from './panel_item/index.js';

/** The top bar's three sections; private in the shell, so typed here. */
interface PanelBoxes {
    readonly _leftBox: St.BoxLayout;
    readonly _centerBox: St.BoxLayout;
    readonly _rightBox: St.BoxLayout;
}

/** The system menu button keeps its icons (network, volume, power…) in this private box. */
interface QuickSettingsButton extends St.Widget {
    readonly _indicators?: St.BoxLayout;
}

/** A top bar button and the wrapper the shell puts it in (kept shown even when the button hides). */
interface PanelButton extends St.Widget {
    readonly container: St.Widget;
}

interface Candidate {
    readonly key: string;
    readonly title: string;
    readonly actor: St.Widget;
    readonly kind: PanelItemKind;
    readonly listed: boolean;
}

/** Prefix of every key of these icons, so they never clash with tray icon ids. */
export const PANEL_KEY_PREFIX = 'panel:';
const QUICK_SETTINGS_ROLE = 'quickSettings';
const RESCAN_DELAY_MS = 300;
/** The default theme's border above a top bar button, used until the theme is known. */
const DEFAULT_BACKGROUND_INSET = 3;
/** These indicators are colored pills by design: only their corners follow the settings. */
const PILL_ROLES = new Set(['screenRecording', 'screenSharing']);

/**
 * PanelStyler — finds the other icons of the top bar (the system's and
 * other extensions') and keeps each one styled as the user set it. These
 * icons stay where their owners put them; only their look changes.
 */
export class PanelStyler {
    private readonly items = new Map<string, PanelItem>();
    private readonly hooks: Array<[Clutter.Actor, number]> = [];
    /** The gap this extension added to each box's inline style, to take off again and nothing else. */
    private readonly spacedBoxes = new Map<St.BoxLayout, string>();
    /** Top bar buttons whose wrapper follows their visibility, with the handler doing it. */
    private readonly syncedContainers = new Map<PanelButton, number>();
    private rescanSource = 0;

    constructor(
        private readonly configuration: Configuration,
        private readonly catalog: ItemCatalog,
        private readonly colors: ColorFilter,
        /** The top bar's colors, for icons that follow its text color. */
        private readonly tone: BarTone,
        /** This extension's own tray, which is styled by the tray itself. */
        private readonly ownRole: string,
        private readonly logger: Logger,
    ) {}

    start(): void {
        const boxes = Main.panel as unknown as PanelBoxes;
        for (const box of [boxes._leftBox, boxes._centerBox, boxes._rightBox])
            this.watch(box);
        const quickSettings = this.quickSettings();
        if (quickSettings?._indicators)
            this.watch(quickSettings._indicators);
        this.applySpacing();
        this.scan();
    }

    /**
     * Names the icons again (e.g. in a new interface language). Only the
     * names change: the icons keep their style, so nothing moves in the bar.
     */
    refreshTexts(): void {
        for (const candidate of this.candidates()) {
            const item = this.items.get(candidate.key);
            if (!item?.alive || item.actor !== candidate.actor)
                continue;
            item.rename(candidate.title);
            this.remember(item);
        }
    }

    applyConfiguration(): void {
        this.applySpacing();
        for (const item of this.items.values())
            this.applyTo(item);
    }

    destroy(): void {
        if (this.rescanSource)
            GLib.source_remove(this.rescanSource);
        this.rescanSource = 0;
        for (const [actor, id] of this.hooks)
            actor.disconnect(id);
        this.hooks.length = 0;
        for (const item of this.items.values())
            item.release();
        this.items.clear();
        for (const box of this.spacedBoxes.keys()) {
            this.setOwnSpacing(box, '');
            box.queue_relayout();
        }
        this.spacedBoxes.clear();
        for (const [button, id] of this.syncedContainers) {
            button.disconnect(id);
            button.container.visible = true;
        }
        this.syncedContainers.clear();
    }

    /**
     * The shell keeps a hidden button's wrapper visible (just empty), and the
     * gap between icons would then show up around nothing: the wrapper of
     * every button follows the button's own visibility instead.
     */
    private syncContainers(): void {
        const statusArea = Main.panel.statusArea as Record<string, unknown>;
        for (const [role, value] of Object.entries(statusArea)) {
            if (role === this.ownRole || !(value instanceof St.Widget) || this.syncedContainers.has(value as PanelButton))
                continue;
            const button = value as PanelButton;
            if (!(button.container instanceof St.Widget))
                continue;
            const sync = (): void => {
                button.container.visible = button.visible;
            };
            this.syncedContainers.set(button, button.connect('notify::visible', sync));
            button.connect('destroy', () => this.syncedContainers.delete(button));
            sync();
        }
    }

    /**
     * The gap between icons applies to the whole top bar: its three
     * sections and the system icons (network, volume, power…).
     */
    private applySpacing(): void {
        const boxes = Main.panel as unknown as PanelBoxes;
        const targets = [boxes._leftBox, boxes._centerBox, boxes._rightBox, this.quickSettings()?._indicators];
        const spacing = this.configuration.current.iconSpacing;
        for (const box of targets) {
            if (!box)
                continue;
            this.setOwnSpacing(box, `spacing: ${spacing}px;`);
            box.queue_relayout();
        }
    }

    /**
     * Replaces only this extension's gap in the box's inline style. Other extensions style the bar's sections inline
     * too (Theme My GNOME's floating islands) and change it later: what they have there now is kept, not what they had
     * when the gap was first set.
     */
    private setOwnSpacing(box: St.BoxLayout, style: string): void {
        const previous = this.spacedBoxes.get(box) ?? '';
        let others = box.get_style() ?? '';
        if (previous !== '' && others.includes(previous))
            others = others.replace(previous, '');
        const next = `${others.trim()} ${style}`.trim();
        box.set_style(next === '' ? null : next);
        if (style === '')
            this.spacedBoxes.delete(box);
        else
            this.spacedBoxes.set(box, style);
    }

    /** New or removed buttons (extensions enabled/disabled, indicators added later) trigger a new scan. */
    private watch(actor: Clutter.Actor): void {
        this.hooks.push([actor, actor.connect('child-added', () => this.scheduleRescan())]);
        this.hooks.push([actor, actor.connect('child-removed', () => this.scheduleRescan())]);
    }

    private scheduleRescan(): void {
        if (this.rescanSource)
            return;
        this.rescanSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RESCAN_DELAY_MS, () => {
            this.rescanSource = 0;
            this.scan();
            return GLib.SOURCE_REMOVE;
        });
    }

    private scan(): void {
        this.syncContainers();
        const candidates = this.candidates();
        const seen = new Set<string>();
        for (const candidate of candidates) {
            seen.add(candidate.key);
            const existing = this.items.get(candidate.key);
            if (existing?.alive && existing.actor === candidate.actor) {
                this.applyTo(existing);
                continue;
            }
            existing?.release();
            const item = new PanelItem(candidate.key, candidate.title, candidate.actor, candidate.kind, candidate.listed,
                this.colors, () => this.remember(item));
            this.items.set(candidate.key, item);
            this.applyTo(item);
        }
        for (const [key, item] of this.items) {
            if (!seen.has(key) || !item.alive) {
                item.release();
                this.items.delete(key);
            }
        }
    }

    private applyTo(item: PanelItem): void {
        try {
            if (!item.listed) {
                item.apply({}, false, this.frameFor(item.key));
                return;
            }
            const style = textColorStyle(this.configuration.current.followTextColor, this.configuration.panelStyleFor(item.key), this.tone.current, this.isPill(item.key));
            item.apply(style, this.configuration.overrideFor(item.key).hidden, this.frameFor(item.key));
            this.remember(item);
        } catch (error) {
            this.logger.error(`Could not style the top bar icon "${item.key}"`, error);
        }
    }

    /** Lists an icon in the preferences once its owner has shown it at least once. */
    private remember(item: PanelItem): void {
        if (item.alive && item.listed && item.shownByOwner)
            this.catalog.remember(item.key, item.title, item.preview, 'panel');
    }

    private frameFor(key: string): PanelFrame {
        const config = this.configuration.current;
        return { radius: config.highlightRadius, highlight: config.hoverHighlight, keepShape: this.isPill(key), backgroundInset: this.backgroundInset() };
    }

    /** One of the theme's colored pills (screen sharing, recording): it has a background of its own. */
    private isPill(key: string): boolean {
        return PILL_ROLES.has(key.slice(PANEL_KEY_PREFIX.length));
    }

    /** The theme's border above a top bar button (we never change the system button's top and bottom). */
    private backgroundInset(): number {
        const node = this.quickSettings()?.peek_theme_node();
        return node ? node.get_border_width(St.Side.TOP) : DEFAULT_BACKGROUND_INSET;
    }

    private quickSettings(): QuickSettingsButton | null {
        const value = (Main.panel.statusArea as Record<string, unknown>)[QUICK_SETTINGS_ROLE];
        return value instanceof St.Widget ? value as QuickSettingsButton : null;
    }

    private candidates(): Candidate[] {
        const result: Candidate[] = [];
        const statusArea = Main.panel.statusArea as Record<string, unknown>;
        for (const [role, value] of Object.entries(statusArea)) {
            if (role === this.ownRole || !(value instanceof St.Widget))
                continue;
            if (role === QUICK_SETTINGS_ROLE) {
                // The system button itself only gets the frame (highlight, radius); its icons are listed one by one.
                result.push({ key: `${PANEL_KEY_PREFIX}${role}`, title: _('System'), actor: value, kind: 'button', listed: false });
                result.push(...this.quickSettingsCandidates(value as QuickSettingsButton));
            } else {
                result.push({ key: `${PANEL_KEY_PREFIX}${role}`, title: this.roleTitle(role, value), actor: value, kind: 'button', listed: true });
            }
        }
        return result;
    }

    /** Each icon of the system menu on its own, named after the shell's field that holds it. */
    private quickSettingsCandidates(button: QuickSettingsButton): Candidate[] {
        const box = button._indicators;
        if (!box)
            return [];
        const names = new Map<Clutter.Actor, string>();
        for (const [field, value] of Object.entries(button as unknown as Record<string, unknown>)) {
            if (value instanceof St.Widget && value.get_parent() === box)
                names.set(value, field.replace(/^_/, ''));
        }
        const used = new Set<string>();
        const result: Candidate[] = [];
        for (const child of box.get_children()) {
            if (!(child instanceof St.Widget))
                continue;
            let name = names.get(child) ?? child.constructor.name;
            for (let n = 2; used.has(name); n++)
                name = `${names.get(child) ?? child.constructor.name}${n}`;
            used.add(name);
            result.push({
                key: `${PANEL_KEY_PREFIX}${QUICK_SETTINGS_ROLE}/${name}`,
                title: `${_('System')}: ${this.indicatorTitle(name)}`,
                actor: child,
                kind: 'indicator',
                listed: true,
            });
        }
        return result;
    }

    private roleTitle(role: string, actor: St.Widget): string {
        if (role === 'dateMenu')
            return _('Clock');
        if (role === 'activities')
            return _('Activities');
        if (role === 'screenSharing')
            return _('Screen sharing');
        if (role === 'screenRecording')
            return _('Screen recording');
        const name = actor.accessible_name;
        return name && name.trim() !== '' ? name : this.humanize(role);
    }

    private indicatorTitle(name: string): string {
        const known: Record<string, string> = {
            network: _('Network'),
            bluetooth: _('Bluetooth'),
            system: _('Power and battery'),
            volumeOutput: _('Volume'),
            volumeInput: _('Microphone'),
            camera: _('Camera'),
            location: _('Location'),
            nightLight: _('Night light'),
            powerProfiles: _('Power mode'),
            remoteAccess: _('Screen capture'),
            doNotDisturb: _('Do not disturb'),
        };
        return known[name] ?? this.humanize(name);
    }

    private humanize(name: string): string {
        const words = name.replace(/[-_@.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
        return words.charAt(0).toUpperCase() + words.slice(1);
    }
}

export { PanelItem } from './panel_item/index.js';
