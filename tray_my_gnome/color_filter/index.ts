import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import St from 'gi://St';

import { DEFAULT_STYLE, type IconStyle } from '../configuration/index.js';
import type { IconInk, InkDetector } from './ink_detector/index.js';

const DECLARATIONS = `
uniform float tmg_hue;
uniform float tmg_saturation;
uniform float tmg_brightness;
uniform float tmg_contrast;
uniform vec4 tmg_tint;
uniform float tmg_tint_mode;
uniform float tmg_invert;
uniform float tmg_outline;
uniform vec2 tmg_shade;

vec3 tmg_hue_rotate(vec3 color, float angle) {
    vec3 axis = vec3(0.57735026);
    float c = cos(angle);
    return color * c + cross(axis, color) * sin(angle) + axis * dot(axis, color) * (1.0 - c);
}

float tmg_luma(vec3 color) {
    return dot(color, vec3(0.2126, 0.7152, 0.0722));
}
`;

// Runs after Cogl's own fragment code: cogl_color_out holds the icon's
// pixel with premultiplied alpha. A solid tint on an icon with a dark
// outline paints only the drawing: the darker a pixel, the less of it.
// The "shapes" tint paints the whole icon in the tint color too, but lets
// the shapes inside it show: the icon's brightest parts get the full
// color, its darkest ones only part of it (tmg_shade is the icon's own
// brightness range; an icon of a single tone is painted whole).
const POST = `
vec4 tmg_pixel = cogl_color_out;
if (tmg_pixel.a > 0.0) {
    vec3 color = tmg_pixel.rgb / tmg_pixel.a;
    float ink = 1.0;
    if (tmg_tint_mode > 0.5)
        ink = mix(1.0, smoothstep(0.1, 0.6, max(max(color.r, color.g), color.b)), tmg_outline);
    float span = tmg_shade.y - tmg_shade.x;
    bool flat_icon = span < 0.15;
    float shade = flat_icon ? 1.0 : clamp((tmg_luma(color) - tmg_shade.x) / span, 0.0, 1.0);
    if (tmg_invert > 0.5) {
        color = vec3(1.0) - color;
        if (!flat_icon)
            shade = 1.0 - shade;
    }
    color = tmg_hue_rotate(color, tmg_hue);
    color = mix(vec3(tmg_luma(color)), color, tmg_saturation);
    color = (color - 0.5) * tmg_contrast + 0.5 + tmg_brightness;
    color = clamp(color, 0.0, 1.0);
    vec3 tinted = tmg_tint_mode > 0.5 ? tmg_tint.rgb : tmg_tint.rgb * tmg_luma(color);
    float tinted_alpha = tmg_pixel.a * ink;
    if (tmg_tint_mode > 1.5)
        tinted_alpha *= mix(0.4, 1.0, shade);
    cogl_color_out = mix(vec4(color * tmg_pixel.a, tmg_pixel.a), vec4(clamp(tinted, 0.0, 1.0) * tinted_alpha, tinted_alpha), tmg_tint.a);
}
`;

/** The color part of a style; absent values leave the colors as they are. */
export type ColorStyle = Pick<IconStyle, 'hueShift' | 'saturation' | 'brightness' | 'contrast' | 'tintColor' | 'tintStrength' | 'tintMode' | 'invert'>;

/** The colors of an icon nobody changed; also the values the preferences show before a change. */
export const NEUTRAL_COLORS: ColorStyle = {
    hueShift: DEFAULT_STYLE.hueShift,
    saturation: DEFAULT_STYLE.saturation,
    brightness: DEFAULT_STYLE.brightness,
    contrast: DEFAULT_STYLE.contrast,
    tintColor: DEFAULT_STYLE.tintColor,
    tintStrength: DEFAULT_STYLE.tintStrength,
    tintMode: DEFAULT_STYLE.tintMode,
    invert: DEFAULT_STYLE.invert,
};

const EFFECT_NAME = 'tray-my-gnome-color';
/** Where the effect keeps its watch on the icon's picture. */
const WATCHES = new WeakMap<Clutter.Actor, number[]>();
const TINT_MODE_INDEX: Record<ColorStyle['tintMode'], number> = { multiply: 0, solid: 1, shapes: 2 };

/** The GPU filter itself: a fragment snippet whose uniforms come from a ColorStyle. */
const ColorEffect = GObject.registerClass({
    GTypeName: 'TrayMyGnomeColorEffect',
}, class ColorEffect extends Clutter.ShaderEffect {
    override vfunc_get_static_snippet(): Cogl.Snippet {
        return Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, DECLARATIONS, POST);
    }

    apply(style: ColorStyle): void {
        const [red, green, blue] = this.rgb(style.tintColor);
        this.set_uniform_float('tmg_hue', 1, [style.hueShift * Math.PI / 180]);
        this.set_uniform_float('tmg_saturation', 1, [style.saturation]);
        this.set_uniform_float('tmg_brightness', 1, [style.brightness]);
        this.set_uniform_float('tmg_contrast', 1, [style.contrast]);
        this.set_uniform_float('tmg_tint', 4, [red, green, blue, style.tintStrength]);
        this.set_uniform_float('tmg_tint_mode', 1, [TINT_MODE_INDEX[style.tintMode]]);
        this.set_uniform_float('tmg_invert', 1, [style.invert ? 1 : 0]);
        this.queue_repaint();
    }

    /** What the icon's picture holds: a dark outline a single-color tint leaves out, and its brightness range. */
    setInk(ink: IconInk): void {
        this.set_uniform_float('tmg_outline', 1, [ink.outlined ? 1 : 0]);
        this.set_uniform_float('tmg_shade', 2, [ink.shadeLow, ink.shadeHigh]);
        this.queue_repaint();
    }

    private rgb(hex: string): [number, number, number] {
        const value = Number.parseInt(hex.slice(1), 16);
        if (Number.isNaN(value))
            return [1, 1, 1];
        return [((value >> 16) & 0xff) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255];
    }
});
type ColorEffect = InstanceType<typeof ColorEffect>;

/**
 * ColorFilter — recolors any actor (hue rotation, saturation, brightness,
 * contrast, inversion, tint). The GPU effect is only attached while it
 * changes something, so an unfiltered actor costs nothing extra. On an
 * icon it also follows the picture (its dark outline, its brightness
 * range).
 */
export class ColorFilter {
    constructor(private readonly ink: InkDetector) {}

    apply(actor: Clutter.Actor, style: ColorStyle): void {
        const current = actor.get_effect(EFFECT_NAME) as ColorEffect | null;
        if (!this.changesColors(style)) {
            this.clear(actor);
            return;
        }
        const effect = current ?? new ColorEffect();
        if (!current) {
            actor.add_effect_with_name(EFFECT_NAME, effect);
            this.watch(actor, effect);
        }
        effect.apply(style);
    }

    clear(actor: Clutter.Actor): void {
        for (const id of WATCHES.get(actor) ?? [])
            actor.disconnect(id);
        WATCHES.delete(actor);
        const current = actor.get_effect(EFFECT_NAME);
        if (current)
            actor.remove_effect(current);
    }

    changesColors(style: ColorStyle): boolean {
        return style.hueShift !== 0 || style.saturation !== 1 || style.brightness !== 0
            || style.contrast !== 1 || style.tintStrength > 0 || style.invert;
    }

    private watch(actor: Clutter.Actor, effect: ColorEffect): void {
        if (!(actor instanceof St.Icon)) {
            // Text and plain shapes are of a single tone, whatever it is: painted whole, so dark ones do not turn faint.
            const flat = actor instanceof St.Label
                || (actor instanceof St.Widget && !(actor instanceof St.DrawingArea) && actor.get_n_children() === 0);
            effect.setInk({ outlined: false, shadeLow: 0, shadeHigh: flat ? 0 : 1 });
            return;
        }
        const update = (): void => effect.setInk(this.ink.inspect(actor.gicon));
        WATCHES.set(actor, [actor.connect('notify::gicon', update)]);
        update();
    }
}
