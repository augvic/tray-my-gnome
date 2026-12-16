import type Cogl from 'gi://Cogl';
import St from 'gi://St';

import type { IconStyle } from '../configuration/index.js';

/** Whether the top bar reads as light or dark. */
export type Tone = 'light' | 'dark';

/** How the top bar looks right now: light or dark, and the colors the theme paints it and its text in. */
export interface BarLook {
    readonly tone: Tone;
    /** The bar's own color ("#rrggbb"), as seen over what is behind it. */
    readonly background: string;
    /** The color of the bar's text and symbolic icons ("#rrggbb"). */
    readonly text: string;
}
export type ToneListener = (look: BarLook) => void;

const BLACK = '#000000';
const WHITE = '#ffffff';
/** Relative luminance of a mid gray (CIE L* 50): above it, a color reads as light. */
const LIGHT_THRESHOLD = 0.184;
/** What is assumed behind a see-through bar, per system color scheme. */
const LIGHT_BACKDROP: Rgba = { red: 0.98, green: 0.98, blue: 0.98, alpha: 1 };
const DARK_BACKDROP: Rgba = { red: 0.13, green: 0.13, blue: 0.15, alpha: 1 };
/** On the top bar while Theme My GNOME draws its groups as floating islands, each with the bar's color. */
const ISLANDS_CLASS = 'theme-my-gnome-islands';

interface Rgba {
    readonly red: number;
    readonly green: number;
    readonly blue: number;
    readonly alpha: number;
}

/** The icon's own colors left as they are, under a tint that keeps the shapes drawn inside it. */
const SHAPES_TINT = {
    hueShift: 0,
    saturation: 1,
    brightness: 0,
    contrast: 1,
    invert: false,
    tintStrength: 1,
    tintMode: 'shapes',
} as const;

/**
 * An icon's style in black and white: the icon in the color that stands
 * out on the bar, and, when it has a background (its owner's, like the
 * screen sharing pill, or one the user set), the icon in the bar's color
 * on a background of the other. "Follow the text color" does the same
 * with the theme's colors: the icon in the bar's text color, or, with a
 * background, the icon in the bar's color on a background of its text
 * color. Both keep the shapes drawn inside the icon. Without either the
 * style is kept as is; black and white wins when both are on.
 */
export function monochromeStyle<S extends Partial<IconStyle>>(style: S, look: BarLook, ownerBackground: boolean): S {
    let ink: string, bar: string;
    if (style.monochrome === true) {
        ink = look.tone === 'light' ? BLACK : WHITE;
        bar = look.tone === 'light' ? WHITE : BLACK;
    } else if (style.followTextColor === true) {
        ink = look.text;
        bar = look.background;
    } else {
        return style;
    }
    const background = ownerBackground || (style.backgroundOpacity ?? 0) > 0;
    return {
        ...style,
        ...SHAPES_TINT,
        tintColor: background ? bar : ink,
        backgroundColor: ink,
        backgroundOpacity: background ? 1 : 0,
    };
}

/**
 * BarTone — watches the top bar's own color (whatever the theme paints
 * it, not the system's light/dark preference) and tells listeners when
 * it turns from light to dark or back.
 */
export class BarTone {
    private look: BarLook;
    private readonly listeners: ToneListener[] = [];
    private readonly hooks: Array<[{ disconnect(id: number): void }, number]> = [];

    constructor(
        private readonly bar: St.Widget,
        /** A plain button of the bar, whose text color is the bar's (Quick Settings). */
        private readonly textSource: () => St.Widget | null,
    ) {
        this.look = this.measure();
    }

    start(): void {
        // Theme changes, the overview's see-through bar and similar all restyle the bar.
        this.hooks.push([this.bar, this.bar.connect('style-changed', () => this.update())]);
        // The theme restyles Quick Settings after the bar: its text color is measured again once it has been.
        const text = this.textSource();
        if (text)
            this.hooks.push([text, text.connect('style-changed', () => this.update())]);
        const settings = St.Settings.get();
        this.hooks.push([settings, settings.connect('notify::color-scheme', () => this.update())]);
        this.update();
    }

    get current(): BarLook {
        return this.look;
    }

    onChanged(listener: ToneListener): void {
        this.listeners.push(listener);
    }

    destroy(): void {
        for (const [source, id] of this.hooks)
            source.disconnect(id);
        this.hooks.length = 0;
        this.listeners.length = 0;
    }

    private update(): void {
        const look = this.measure();
        if (look.tone === this.look.tone && look.background === this.look.background && look.text === this.look.text)
            return;
        this.look = look;
        for (const listener of this.listeners)
            listener(look);
    }

    private measure(): BarLook {
        const backdrop = St.Settings.get().color_scheme === St.SystemColorScheme.PREFER_LIGHT ? LIGHT_BACKDROP : DARK_BACKDROP;
        // get_theme_node() rather than peek_theme_node(): after a theme change the bar is restyled before its
        // buttons, and peek would still return their old look, so the icons would keep the old text color.
        const node = this.surface().get_theme_node();
        let background = backdrop;
        if (node) {
            let color = this.rgba(node.get_background_color());
            const [gradient, start, end] = node.get_background_gradient();
            if (gradient !== St.GradientType.NONE)
                color = this.average(this.rgba(start), this.rgba(end));
            // A see-through bar shows what is behind it: blended over the backdrop.
            background = this.over(color, backdrop);
        }
        const tone = this.toneOf(background);
        const textNode = this.textSource()?.get_theme_node();
        const text = textNode ? this.hex(this.rgba(textNode.get_foreground_color())) : tone === 'light' ? BLACK : WHITE;
        return { tone, background: this.hex(background), text };
    }

    /** Where the bar's color is: the bar, or with islands the group of status icons, which carries it then. */
    private surface(): St.Widget {
        if (this.bar.has_style_class_name(ISLANDS_CLASS)) {
            const right = (this.bar as St.Widget & { _rightBox?: St.Widget })._rightBox;
            if (right)
                return right;
        }
        return this.bar;
    }

    private hex(color: Rgba): string {
        const channel = (value: number): string => Math.round(Math.min(1, Math.max(0, value)) * 255).toString(16).padStart(2, '0');
        return `#${channel(color.red)}${channel(color.green)}${channel(color.blue)}`;
    }

    private toneOf(color: Rgba): Tone {
        const linear = (channel: number): number =>
            channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        const luminance = 0.2126 * linear(color.red) + 0.7152 * linear(color.green) + 0.0722 * linear(color.blue);
        return luminance > LIGHT_THRESHOLD ? 'light' : 'dark';
    }

    private over(top: Rgba, bottom: Rgba): Rgba {
        const mix = (a: number, b: number): number => a * top.alpha + b * (1 - top.alpha);
        return { red: mix(top.red, bottom.red), green: mix(top.green, bottom.green), blue: mix(top.blue, bottom.blue), alpha: 1 };
    }

    private average(a: Rgba, b: Rgba): Rgba {
        return { red: (a.red + b.red) / 2, green: (a.green + b.green) / 2, blue: (a.blue + b.blue) / 2, alpha: (a.alpha + b.alpha) / 2 };
    }

    private rgba(color: Cogl.Color): Rgba {
        return { red: color.red / 255, green: color.green / 255, blue: color.blue / 255, alpha: color.alpha / 255 };
    }
}
