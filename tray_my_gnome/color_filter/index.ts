import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';

import { DEFAULT_STYLE, type IconStyle } from '../configuration/index.js';

const DECLARATIONS = `
uniform float tmg_hue;
uniform float tmg_saturation;
uniform float tmg_brightness;
uniform float tmg_contrast;
uniform vec4 tmg_tint;
uniform float tmg_tint_solid;
uniform float tmg_invert;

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
// pixel with premultiplied alpha.
const POST = `
vec4 tmg_pixel = cogl_color_out;
if (tmg_pixel.a > 0.0) {
    vec3 color = tmg_pixel.rgb / tmg_pixel.a;
    if (tmg_invert > 0.5)
        color = vec3(1.0) - color;
    color = tmg_hue_rotate(color, tmg_hue);
    color = mix(vec3(tmg_luma(color)), color, tmg_saturation);
    color = (color - 0.5) * tmg_contrast + 0.5 + tmg_brightness;
    color = clamp(color, 0.0, 1.0);
    vec3 tinted = tmg_tint_solid > 0.5 ? tmg_tint.rgb : tmg_tint.rgb * tmg_luma(color);
    color = clamp(mix(color, tinted, tmg_tint.a), 0.0, 1.0);
    cogl_color_out = vec4(color * tmg_pixel.a, tmg_pixel.a);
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
        this.set_uniform_float('tmg_tint_solid', 1, [style.tintMode === 'solid' ? 1 : 0]);
        this.set_uniform_float('tmg_invert', 1, [style.invert ? 1 : 0]);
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
 * changes something, so an unfiltered actor costs nothing extra.
 */
export class ColorFilter {
    apply(actor: Clutter.Actor, style: ColorStyle): void {
        const current = actor.get_effect(EFFECT_NAME) as ColorEffect | null;
        if (!this.changesColors(style)) {
            if (current)
                actor.remove_effect(current);
            return;
        }
        const effect = current ?? new ColorEffect();
        if (!current)
            actor.add_effect_with_name(EFFECT_NAME, effect);
        effect.apply(style);
    }

    clear(actor: Clutter.Actor): void {
        const current = actor.get_effect(EFFECT_NAME);
        if (current)
            actor.remove_effect(current);
    }

    changesColors(style: ColorStyle): boolean {
        return style.hueShift !== 0 || style.saturation !== 1 || style.brightness !== 0
            || style.contrast !== 1 || style.tintStrength > 0 || style.invert;
    }
}
