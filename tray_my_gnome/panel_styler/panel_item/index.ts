import type Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';

import { NEUTRAL_COLORS, type ColorFilter, type ColorStyle } from '../../color_filter/index.js';
import { cssColor, DEFAULT_STYLE, type IconStyle } from '../../configuration/index.js';
import type { IconPreview } from '../../status_notifier_watcher/index.js';

/**
 * button: a whole top bar button (another extension, the clock…), whose
 * side padding is its "-natural-hpadding"; indicator: one icon inside the
 * system menu button (network, volume, power…).
 */
export type PanelItemKind = 'button' | 'indicator';

/** How every top bar button's hover highlight looks (the General settings). */
export interface PanelFrame {
    readonly radius: number;
    readonly highlight: boolean;
    /**
     * Colored pills (screen sharing, recording): they get the corner radius
     * but keep the theme's padding and borders unless the user sets a padding.
     */
    readonly keepShape: boolean;
    /**
     * How far from the bar's top and bottom a background is drawn: the
     * theme's own colored pills sit this far in, inside their border.
     */
    readonly backgroundInset: number;
}

const NO_HIGHLIGHT_CLASS = 'tray-my-gnome-no-highlight';
/** A background color of the user's: the theme's own (e.g. the orange pill) gives way to it. */
const OWN_BACKGROUND_CLASS = 'tray-my-gnome-own-background';
/** The theme's class of everything in the top bar that lights up under the pointer. */
const PANEL_BUTTON_CLASS = 'panel-button';
/** Lets the new padding be laid out before measuring again. */
const ALIGN_DELAY_MS = 80;
/** Each round moves the content by the measured error; this many always settle it. */
const MAX_ALIGN_ROUNDS = 6;

/**
 * PanelItem — an icon in the top bar that belongs to the shell or to
 * another extension. Changes only what the user asked for, remembers
 * how it was, and puts everything back when released.
 */
export class PanelItem {
    private readonly originalStyle: string | null;
    /** What we fade (never what draws the background), with the opacity it had before. */
    private readonly painted = new Map<Clutter.Actor, number>();
    /** What has our color filter on. */
    private readonly colored = new Set<Clutter.Actor>();
    private readonly iconSizes = new Map<St.Icon, number>();
    /** Icons at the edges whose own side padding we removed, with their inline style before. */
    private readonly edgeIcons = new Map<St.Icon, string | null>();
    /**
     * Widgets inside it that draw their own highlight (e.g. Astra Monitor's
     * one per monitor, its outer button drawing none), with their inline style before.
     */
    private readonly innerSurfaces = new Map<St.Widget, string | null>();
    /** The side padding we set so the picture sits exactly "padding" pixels from the edge (null: the owner's). */
    private sidePadding: number | null = null;
    private alignRounds = 0;
    private alignSource = 0;
    private readonly hooks = new Map<Clutter.Actor, number>();
    private style: Partial<IconStyle> = {};
    private frame: PanelFrame | null = null;
    private hidden = false;
    /** Whether the owner wants the icon visible (tracked while we keep it hidden). */
    private ownerVisible: boolean;
    private visibilityId = 0;
    private reapplySource = 0;
    private released = false;

    constructor(
        readonly key: string,
        private name: string,
        readonly actor: St.Widget,
        private readonly kind: PanelItemKind,
        /** Whether the user can configure it (false: only the General frame settings reach it). */
        readonly listed: boolean,
        private readonly colors: ColorFilter,
        /** Called whenever its owner shows it (icons like the microphone only appear while in use). */
        private readonly onShown: () => void = () => {},
    ) {
        this.originalStyle = actor.get_style();
        this.ownerVisible = actor.visible;
        this.visibilityId = actor.connect('notify::visible', () => this.onVisibilityChanged());
        // Its owner (e.g. a disabled extension) may destroy it at any time: there is nothing to restore then.
        actor.connect('destroy', () => {
            this.released = true;
            this.stopTimers();
            this.hooks.clear();
            this.iconSizes.clear();
            this.edgeIcons.clear();
            this.innerSurfaces.clear();
            this.painted.clear();
            this.colored.clear();
        });
    }

    /** How the preferences list it (in the interface language). */
    get title(): string {
        return this.name;
    }

    /** Takes a new name (e.g. in another interface language) without touching the icon itself. */
    rename(title: string): void {
        this.name = title;
    }

    get alive(): boolean {
        return !this.released;
    }

    /** Whether the owner shows it (so it is worth listing in the preferences). */
    get shownByOwner(): boolean {
        return this.hidden ? this.ownerVisible : this.actor.visible;
    }

    get preview(): IconPreview | null {
        const icon = this.icons()[0];
        const gicon = icon?.gicon ?? null;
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

    apply(style: Partial<IconStyle>, hidden: boolean, frame: PanelFrame | null): void {
        if (this.released)
            return;
        this.style = style;
        this.frame = frame;
        this.applyInlineStyle();
        this.applyHighlight();
        this.applyIconSize();
        this.applyColors();
        this.applyHidden(hidden);
        this.hookDescendants();
        this.alignRounds = 0;
        this.scheduleAlign();
    }

    release(): void {
        if (this.released)
            return;
        this.released = true;
        this.stopTimers();
        for (const [actor, id] of this.hooks)
            actor.disconnect(id);
        this.hooks.clear();
        this.actor.disconnect(this.visibilityId);
        this.actor.set_style(this.originalStyle);
        this.actor.remove_style_class_name(NO_HIGHLIGHT_CLASS);
        this.actor.remove_style_class_name(OWN_BACKGROUND_CLASS);
        this.actor.queue_relayout();
        for (const [surface, style] of this.innerSurfaces) {
            surface.set_style(style);
            surface.remove_style_class_name(NO_HIGHLIGHT_CLASS);
            surface.remove_style_class_name(OWN_BACKGROUND_CLASS);
        }
        this.innerSurfaces.clear();
        for (const [icon, size] of this.iconSizes)
            icon.icon_size = size;
        this.iconSizes.clear();
        for (const [icon, style] of this.edgeIcons)
            icon.set_style(style);
        this.edgeIcons.clear();
        for (const [actor, opacity] of this.painted) {
            actor.opacity = opacity;
        }
        this.painted.clear();
        for (const actor of this.colored)
            this.colors.clear(actor);
        this.colored.clear();
        if (this.hidden)
            this.actor.visible = this.ownerVisible;
    }

    /**
     * The owner's inline style, plus the side padding, corner radius and
     * background we set. The theme's transparent side borders go too: like
     * the tray's own icons, the frame's sides are then only the padding.
     * Radius and background go on what draws the highlight: the button
     * itself, or the buttons inside it when it draws none of its own.
     */
    private applyInlineStyle(): void {
        const padding = this.sidePadding;
        const extra: string[] = [];
        if (this.frame && this.kind === 'button' && !this.frame.keepShape)
            extra.push('border-left-width: 0px; border-right-width: 0px;');
        extra.push(...this.backgroundBand());
        const look = this.surfaceStyle();
        const surfaces = this.surfaces();
        const background = this.ownBackground() !== null;
        for (const surface of surfaces) {
            if (background)
                surface.add_style_class_name(OWN_BACKGROUND_CLASS);
            else
                surface.remove_style_class_name(OWN_BACKGROUND_CLASS);
            if (surface === this.actor) {
                extra.push(...look);
                continue;
            }
            if (!this.innerSurfaces.has(surface))
                this.innerSurfaces.set(surface, surface.get_style());
            const inner = `${this.innerSurfaces.get(surface) ?? ''} ${look.join(' ')}`.trim();
            if (surface.get_style() !== (inner === '' ? null : inner))
                surface.set_style(inner === '' ? null : inner);
        }
        if (!surfaces.includes(this.actor))
            this.actor.remove_style_class_name(OWN_BACKGROUND_CLASS);
        if (padding !== null) {
            extra.push(this.kind === 'button'
                ? `-natural-hpadding: ${padding}px; -minimum-hpadding: ${padding}px;`
                : `padding-left: ${padding}px; padding-right: ${padding}px;`);
        }
        const style = `${this.originalStyle ?? ''} ${extra.join(' ')}`.trim();
        const next = style === '' ? null : style;
        if (this.actor.get_style() === next)
            return;
        this.actor.set_style(next);
        // Panel buttons read their side padding when the style changes, but the
        // shell does not lay them out again for it: ask for that explicitly.
        this.actor.queue_relayout();
    }

    /**
     * A background spans the whole frame, so a frame as tall as the bar
     * would get a taller one than the theme's pills (which keep it inside
     * their border): such a frame is moved in from the top and bottom by
     * that border instead. Frames that keep their border already are.
     */
    private backgroundBand(): string[] {
        if (!this.frame || this.ownBackground() === null)
            return [];
        const inset = `margin-top: ${this.frame.backgroundInset}px; margin-bottom: ${this.frame.backgroundInset}px;`;
        if (this.kind === 'indicator')
            return [inset];
        if (!this.frame.keepShape && this.surfaces().includes(this.actor))
            return [`border-top-width: 0px; border-bottom-width: 0px; ${inset}`];
        return [];
    }

    /** The opacity of the background the user set, or null to keep the owner's. */
    private ownBackground(): number | null {
        const opacity = this.style.backgroundOpacity;
        return opacity !== undefined && opacity > 0 ? opacity : null;
    }

    /** Corner radius and background, for whatever draws the highlight. */
    private surfaceStyle(): string[] {
        const look: string[] = [];
        // Only once the user set one: until then (and at 0) the owner's background stays.
        const background = this.ownBackground();
        if (background !== null) {
            const color = this.style.backgroundColor ?? DEFAULT_STYLE.backgroundColor;
            look.push(`background-color: ${cssColor(color, background)};`);
        }
        // A system icon lights up with the whole system button: it is rounded only when it has a background.
        if (this.frame && (this.kind === 'button' || background !== null))
            look.push(`border-radius: ${this.frame.radius}px;`);
        return look;
    }

    /**
     * What lights up under the pointer: the button itself, or else the
     * buttons inside it (stopping at the first level found).
     */
    private surfaces(): St.Widget[] {
        if (this.kind === 'indicator' || this.actor.has_style_class_name(PANEL_BUTTON_CLASS))
            return [this.actor];
        const found: St.Widget[] = [];
        const visit = (actor: Clutter.Actor): void => {
            for (const child of actor.get_children()) {
                if (child instanceof St.Widget && child.has_style_class_name(PANEL_BUTTON_CLASS))
                    found.push(child);
                else
                    visit(child);
            }
        };
        visit(this.actor);
        return found.length > 0 ? found : [this.actor];
    }

    /** How far the picture should be from each side: what the user set, otherwise the tray icons' default. */
    private targetInset(): number {
        return this.style.paddingHorizontal ?? DEFAULT_STYLE.paddingHorizontal;
    }

    private scheduleAlign(): void {
        if (this.alignSource || this.released)
            return;
        this.alignSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ALIGN_DELAY_MS, () => {
            this.alignSource = 0;
            this.align();
            return GLib.SOURCE_REMOVE;
        });
    }

    /**
     * Owners draw their content with their own margins (icon padding, the
     * theme's button padding…), so the picture's real distance from the
     * edge is measured and the side padding corrected until it matches.
     */
    private align(): void {
        if (this.released || !this.actor.visible || !this.actor.mapped || this.actor.width <= 0)
            return;
        // Colored pills (screen recording…) keep their shape unless the user sets a padding for them.
        if (this.kind === 'button' && this.frame?.keepShape && this.style.paddingHorizontal === undefined)
            return;
        this.trimEdgeIcons();
        const inset = this.measureInset();
        if (inset === null)
            return;
        const delta = this.targetInset() - inset;
        if (Math.abs(delta) < 1 || this.alignRounds >= MAX_ALIGN_ROUNDS)
            return;
        const current = this.sidePadding ?? this.ownerPadding();
        const next = Math.max(0, Math.round(current + delta));
        if (next === this.sidePadding)
            return;
        this.sidePadding = next;
        this.alignRounds++;
        this.applyInlineStyle();
        this.scheduleAlign();
    }

    private ownerPadding(): number {
        const node = this.actor.get_theme_node();
        return this.kind === 'button' ? node.get_length('-natural-hpadding') : node.get_padding(St.Side.LEFT);
    }

    /** Distance from the left edge of the frame to the first thing drawn in it, or null if nothing is. */
    private measureInset(): number | null {
        const [frameX] = this.actor.get_transformed_position();
        let first = Number.POSITIVE_INFINITY;
        for (const leaf of this.leaves()) {
            const [x] = leaf.get_transformed_position();
            first = Math.min(first, x);
        }
        return Number.isFinite(first) && Number.isFinite(frameX) ? first - frameX : null;
    }

    /** The visible pieces that draw something: icons, labels and childless actors with a size. */
    private leaves(): Clutter.Actor[] {
        const found: Clutter.Actor[] = [];
        const visit = (actor: Clutter.Actor): void => {
            for (const child of actor.get_children()) {
                if (!child.visible || !child.mapped || child.width <= 0)
                    continue;
                const children = child.get_children().filter(grandchild => grandchild.visible);
                if (child instanceof St.Icon || child instanceof St.Label || children.length === 0)
                    found.push(child);
                else
                    visit(child);
            }
        };
        visit(this.actor);
        return found;
    }

    /**
     * Panel icons carry their own side padding, which would keep the
     * picture farther from the edge than asked: it is removed on the
     * outer side of the first and last icon (the spacing between icons
     * inside the button stays the owner's).
     */
    private trimEdgeIcons(): void {
        const leaves = this.leaves().sort((a, b) => a.get_transformed_position()[0] - b.get_transformed_position()[0]);
        const first = leaves[0];
        const last = leaves[leaves.length - 1];
        for (const [leaf, side] of [[first, 'left'], [last, 'right']] as const) {
            if (!(leaf instanceof St.Icon))
                continue;
            const padding = leaf.get_theme_node().get_padding(side === 'left' ? St.Side.LEFT : St.Side.RIGHT);
            if (padding <= 0)
                continue;
            if (!this.edgeIcons.has(leaf))
                this.edgeIcons.set(leaf, leaf.get_style());
            leaf.set_style(`${leaf.get_style() ?? ''} padding-${side}: 0px;`.trim());
        }
    }

    private stopTimers(): void {
        if (this.reapplySource)
            GLib.source_remove(this.reapplySource);
        if (this.alignSource)
            GLib.source_remove(this.alignSource);
        this.reapplySource = 0;
        this.alignSource = 0;
    }

    private applyHighlight(): void {
        const off = this.frame !== null && this.kind === 'button' && !this.frame.highlight;
        for (const surface of this.surfaces()) {
            if (off)
                surface.add_style_class_name(NO_HIGHLIGHT_CLASS);
            else
                surface.remove_style_class_name(NO_HIGHLIGHT_CLASS);
        }
    }

    private applyIconSize(): void {
        const size = this.style.iconSize;
        for (const icon of this.icons()) {
            if (size === undefined) {
                const original = this.iconSizes.get(icon);
                if (original !== undefined)
                    icon.icon_size = original;
                this.iconSizes.delete(icon);
                continue;
            }
            if (!this.iconSizes.has(icon))
                this.iconSizes.set(icon, icon.icon_size);
            if (icon.icon_size !== size)
                icon.icon_size = size;
        }
    }

    /** Opacity and color filters reach the icon's content only, never the background behind it. */
    private applyColors(): void {
        const targets = this.contents();
        for (const [actor, opacity] of this.painted) {
            if (targets.includes(actor))
                continue;
            actor.opacity = opacity;
            this.painted.delete(actor);
        }
        for (const actor of targets) {
            if (!this.painted.has(actor)) {
                this.painted.set(actor, actor.opacity);
                actor.connect('destroy', () => this.painted.delete(actor));
            }
            const original = this.painted.get(actor) ?? 255;
            actor.opacity = this.style.opacity !== undefined ? Math.round(this.style.opacity * 255) : original;
        }

        const colors = { ...NEUTRAL_COLORS, ...this.colorsOf(this.style) };
        // Keeping the shapes takes each picture's own brightness range: every piece is painted by itself.
        const colorTargets = colors.tintMode === 'shapes' && colors.tintStrength > 0 ? this.pieces(targets) : targets;
        for (const actor of this.colored) {
            if (colorTargets.includes(actor))
                continue;
            this.colors.clear(actor);
            this.colored.delete(actor);
        }
        for (const actor of colorTargets) {
            if (!this.colored.has(actor)) {
                this.colored.add(actor);
                actor.connect('destroy', () => this.colored.delete(actor));
            }
            this.colors.apply(actor, colors);
        }
    }

    /** The icons, labels and other childless actors inside `actors`, shown or not. */
    private pieces(actors: readonly Clutter.Actor[]): Clutter.Actor[] {
        return actors.flatMap(actor => {
            const children = actor.get_children();
            return actor instanceof St.Icon || actor instanceof St.Label || children.length === 0
                ? [actor] : this.pieces(children);
        });
    }

    private colorsOf(style: Partial<IconStyle>): Partial<ColorStyle> {
        const picked: Record<string, unknown> = {};
        for (const property of Object.keys(NEUTRAL_COLORS) as (keyof ColorStyle)[]) {
            if (style[property] !== undefined)
                picked[property] = style[property];
        }
        return picked as Partial<ColorStyle>;
    }

    private applyHidden(hidden: boolean): void {
        if (hidden === this.hidden)
            return;
        if (hidden) {
            this.ownerVisible = this.actor.visible;
            this.hidden = true;
            this.actor.visible = false;
        } else {
            this.hidden = false;
            this.actor.visible = this.ownerVisible;
        }
    }

    /**
     * The owner shows/hides its icon at will; while hidden by the user, only
     * remember what it wanted. Once shown, it is listed and its padding
     * measured again (it could not be measured while hidden).
     */
    private onVisibilityChanged(): void {
        if (this.released)
            return;
        if (this.hidden) {
            if (!this.actor.visible)
                return;
            this.ownerVisible = true;
            this.actor.visible = false;
        } else if (!this.actor.visible) {
            return;
        } else {
            this.alignRounds = 0;
            this.scheduleAlign();
        }
        this.onShown();
    }

    /**
     * What gets recolored: what is drawn inside each surface that paints a
     * background (the button, its inner buttons or the indicator), not the
     * surface itself.
     */
    private contents(): Clutter.Actor[] {
        return this.surfaces().flatMap(surface => surface.get_children());
    }

    private icons(): St.Icon[] {
        const found: St.Icon[] = [];
        const visit = (actor: Clutter.Actor): void => {
            if (actor instanceof St.Icon)
                found.push(actor);
            for (const child of actor.get_children())
                visit(child);
        };
        visit(this.actor);
        return found;
    }

    /** Owners often rebuild their content (new icons): style those too. */
    private hookDescendants(): void {
        const visit = (actor: Clutter.Actor): void => {
            if (!this.hooks.has(actor)) {
                const id = actor.connect('child-added', () => this.scheduleReapply());
                this.hooks.set(actor, id);
                actor.connect('destroy', () => this.hooks.delete(actor));
            }
            for (const child of actor.get_children())
                visit(child);
        };
        visit(this.actor);
    }

    private scheduleReapply(): void {
        if (this.reapplySource || this.released)
            return;
        this.reapplySource = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.reapplySource = 0;
            this.apply(this.style, this.hidden, this.frame);
            return GLib.SOURCE_REMOVE;
        });
    }
}
