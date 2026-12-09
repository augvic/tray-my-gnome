import type Cogl from 'gi://Cogl';
import St from 'gi://St';

import type { IconStyle } from '../configuration/index.js';

/** How the top bar looks right now: light or dark. */
export type Tone = 'light' | 'dark';
export type ToneListener = (tone: Tone) => void;

const BLACK = '#000000';
const WHITE = '#ffffff';
/** Relative luminance of a mid gray (CIE L* 50): above it, a color reads as light. */
const LIGHT_THRESHOLD = 0.184;
/** What is assumed behind a see-through bar, per system color scheme. */
const LIGHT_BACKDROP: Rgba = { red: 0.98, green: 0.98, blue: 0.98, alpha: 1 };
const DARK_BACKDROP: Rgba = { red: 0.13, green: 0.13, blue: 0.15, alpha: 1 };

interface Rgba {
    readonly red: number;
    readonly green: number;
    readonly blue: number;
    readonly alpha: number;
}

/**
 * An icon's style in black and white: the icon in the color that stands
 * out on the bar, and, when it has a background (its owner's, like the
 * screen sharing pill, or one the user set), the icon in the bar's color
 * on a background of the other. Without "monochrome" the style is kept as is.
 */
export function monochromeStyle<S extends Partial<IconStyle>>(style: S, tone: Tone, ownerBackground: boolean): S {
    if (style.monochrome !== true)
        return style;
    const contrast = tone === 'light' ? BLACK : WHITE;
    const same = tone === 'light' ? WHITE : BLACK;
    const background = ownerBackground || (style.backgroundOpacity ?? 0) > 0;
    return {
        ...style,
        hueShift: 0,
        saturation: 1,
        brightness: 0,
        contrast: 1,
        invert: false,
        tintColor: background ? same : contrast,
        tintStrength: 1,
        tintMode: 'solid',
        backgroundColor: contrast,
        backgroundOpacity: background ? 1 : 0,
    };
}

/**
 * BarTone — watches the top bar's own color (whatever the theme paints
 * it, not the system's light/dark preference) and tells listeners when
 * it turns from light to dark or back.
 */
export class BarTone {
    private tone: Tone;
    private readonly listeners: ToneListener[] = [];
    private readonly hooks: Array<[{ disconnect(id: number): void }, number]> = [];

    constructor(private readonly bar: St.Widget) {
        this.tone = this.measure();
    }

    start(): void {
        // Theme changes, the overview's see-through bar and similar all restyle the bar.
        this.hooks.push([this.bar, this.bar.connect('style-changed', () => this.update())]);
        const settings = St.Settings.get();
        this.hooks.push([settings, settings.connect('notify::color-scheme', () => this.update())]);
        this.update();
    }

    get current(): Tone {
        return this.tone;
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
        const tone = this.measure();
        if (tone === this.tone)
            return;
        this.tone = tone;
        for (const listener of this.listeners)
            listener(tone);
    }

    private measure(): Tone {
        const backdrop = St.Settings.get().color_scheme === St.SystemColorScheme.PREFER_LIGHT ? LIGHT_BACKDROP : DARK_BACKDROP;
        const node = this.bar.peek_theme_node();
        if (!node)
            return this.toneOf(backdrop);
        let color = this.rgba(node.get_background_color());
        const [gradient, start, end] = node.get_background_gradient();
        if (gradient !== St.GradientType.NONE)
            color = this.average(this.rgba(start), this.rgba(end));
        // A see-through bar shows what is behind it: blended over the backdrop.
        return this.toneOf(this.over(color, backdrop));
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
