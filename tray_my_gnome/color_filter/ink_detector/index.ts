import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

/** The size icons are looked at: big enough to tell an outline from the drawing, small enough to be quick. */
const SAMPLE_SIZE = 32;
/** A pixel this dark (its brightest channel, 0–1) is taken for outline or shadow. */
const DARK = 0.15;
/** Below this alpha a pixel counts as empty space around the drawing. */
const EMPTY = 0.1;
/** The outline must be at least this share of the icon, so a stray dark pixel is not one. */
const MIN_OUTLINE_SHARE = 0.03;
/** Share of the dark pixels that must touch the empty space around the icon. */
const MIN_OUTLINE_EDGE = 0.5;
/** How much more the dark pixels sit on the border than the rest of the drawing. */
const MIN_EDGE_LEAD = 0.3;
const CACHE_LIMIT = 64;
/** Share of the drawing left out at each end of its brightness range, so a few stray pixels do not stretch it. */
const SHADE_TAIL = 0.05;
const SHADE_BINS = 64;

/** What an icon's picture says about how to paint it in one color. */
export interface IconInk {
    /** A drawing wrapped in a dark rim or drop shadow. */
    readonly outlined: boolean;
    /** The brightness (0–1) of the icon's darkest and brightest parts, without the extremes. */
    readonly shadeLow: number;
    readonly shadeHigh: number;
}

/** What is assumed of an icon that cannot be read: no rim, the full brightness range. */
const UNKNOWN_INK: IconInk = { outlined: false, shadeLow: 0, shadeHigh: 1 };

/**
 * InkDetector — tells whether an icon is a drawing wrapped in a dark
 * outline or drop shadow (like Discord's white logo with its black rim).
 * Painted in a single color, such an icon must leave that rim out, or the
 * rim takes the color too and the icon looks swollen, with a glow around it.
 * It also measures how dark and light the drawing gets, so a tint that
 * keeps the shapes inside the icon can spread them over the whole range.
 */
export class InkDetector {
    private readonly cache = new Map<string, IconInk>();

    inspect(gicon: Gio.Icon | null): IconInk {
        if (!gicon)
            return UNKNOWN_INK;
        const key = this.keyOf(gicon);
        if (key === null)
            return UNKNOWN_INK;
        const known = this.cache.get(key);
        if (known !== undefined)
            return known;
        const pixbuf = this.load(gicon);
        const ink = pixbuf && this.readable(pixbuf)
            ? { outlined: this.outlined(pixbuf), ...this.shadeRange(pixbuf) }
            : UNKNOWN_INK;
        if (this.cache.size >= CACHE_LIMIT)
            this.cache.clear();
        this.cache.set(key, ink);
        return ink;
    }

    hasDarkOutline(gicon: Gio.Icon | null): boolean {
        return this.inspect(gicon).outlined;
    }

    /** The brightness of the drawing's darkest and brightest parts (empty space left out). */
    shadeRange(pixbuf: GdkPixbuf.Pixbuf): { shadeLow: number; shadeHigh: number } {
        if (!this.readable(pixbuf))
            return { shadeLow: UNKNOWN_INK.shadeLow, shadeHigh: UNKNOWN_INK.shadeHigh };
        const width = pixbuf.get_width();
        const height = pixbuf.get_height();
        const stride = pixbuf.get_rowstride();
        const pixels = pixbuf.get_pixels();
        const bins = new Array<number>(SHADE_BINS).fill(0);
        let total = 0;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const offset = y * stride + x * 4;
                const alpha = (pixels[offset + 3] ?? 0) / 255;
                if (alpha < EMPTY)
                    continue;
                const luma = (0.2126 * (pixels[offset] ?? 0) + 0.7152 * (pixels[offset + 1] ?? 0) + 0.0722 * (pixels[offset + 2] ?? 0)) / 255;
                bins[Math.min(SHADE_BINS - 1, Math.floor(luma * SHADE_BINS))] += alpha;
                total += alpha;
            }
        }
        if (total === 0)
            return { shadeLow: UNKNOWN_INK.shadeLow, shadeHigh: UNKNOWN_INK.shadeHigh };
        const at = (share: number): number => {
            let seen = 0;
            for (let bin = 0; bin < SHADE_BINS; bin++) {
                seen += bins[bin] ?? 0;
                if (seen >= share * total)
                    return (bin + 0.5) / SHADE_BINS;
            }
            return 1;
        };
        return { shadeLow: at(SHADE_TAIL), shadeHigh: at(1 - SHADE_TAIL) };
    }

    /** True when the icon's dark pixels form a rim around a lighter drawing. */
    outlined(pixbuf: GdkPixbuf.Pixbuf): boolean {
        if (!this.readable(pixbuf))
            return false;
        const width = pixbuf.get_width();
        const height = pixbuf.get_height();
        const stride = pixbuf.get_rowstride();
        const pixels = pixbuf.get_pixels();
        const radius = Math.max(1, Math.round(Math.max(width, height) / 16));
        const alphaAt = (x: number, y: number): number =>
            x < 0 || y < 0 || x >= width || y >= height ? 0 : (pixels[y * stride + x * 4 + 3] ?? 0) / 255;
        const onBorder = (x: number, y: number): boolean => {
            for (let dy = -radius; dy <= radius; dy++) {
                for (let dx = -radius; dx <= radius; dx++) {
                    if (alphaAt(x + dx, y + dy) < EMPTY)
                        return true;
                }
            }
            return false;
        };

        let dark = 0, darkOnBorder = 0, ink = 0, inkOnBorder = 0;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const offset = y * stride + x * 4;
                const alpha = (pixels[offset + 3] ?? 0) / 255;
                if (alpha === 0)
                    continue;
                const brightest = Math.max(pixels[offset] ?? 0, pixels[offset + 1] ?? 0, pixels[offset + 2] ?? 0) / 255;
                const border = onBorder(x, y) ? alpha : 0;
                if (brightest < DARK) {
                    dark += alpha;
                    darkOnBorder += border;
                } else {
                    ink += alpha;
                    inkOnBorder += border;
                }
            }
        }
        if (dark === 0 || ink === 0 || dark / (dark + ink) < MIN_OUTLINE_SHARE)
            return false;
        const darkEdge = darkOnBorder / dark;
        const inkEdge = inkOnBorder / ink;
        return darkEdge >= MIN_OUTLINE_EDGE && darkEdge - inkEdge >= MIN_EDGE_LEAD;
    }

    /** Only 8-bit RGBA pictures are looked at. */
    private readable(pixbuf: GdkPixbuf.Pixbuf): boolean {
        return pixbuf.get_has_alpha() && pixbuf.get_n_channels() === 4 && pixbuf.get_bits_per_sample() === 8;
    }

    private keyOf(gicon: Gio.Icon): string | null {
        if (gicon instanceof Gio.BytesIcon)
            return `bytes:${GLib.compute_checksum_for_bytes(GLib.ChecksumType.MD5, gicon.get_bytes())}`;
        return gicon.to_string();
    }

    private load(gicon: Gio.Icon): GdkPixbuf.Pixbuf | null {
        try {
            if (gicon instanceof Gio.ThemedIcon) {
                const file = new St.IconTheme().lookup_by_gicon(gicon, SAMPLE_SIZE, St.IconLookupFlags.FORCE_SIZE)?.get_filename();
                return file ? GdkPixbuf.Pixbuf.new_from_file_at_scale(file, SAMPLE_SIZE, SAMPLE_SIZE, true) : null;
            }
            if ('load' in gicon && typeof gicon.load === 'function') {
                const [stream] = (gicon as Gio.LoadableIcon).load(SAMPLE_SIZE, null);
                try {
                    return GdkPixbuf.Pixbuf.new_from_stream_at_scale(stream, SAMPLE_SIZE, SAMPLE_SIZE, true, null);
                } finally {
                    stream.close(null);
                }
            }
        } catch {
            // An icon that cannot be read is painted as it is.
        }
        return null;
    }
}
