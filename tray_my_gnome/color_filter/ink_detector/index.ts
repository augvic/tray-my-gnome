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

/**
 * InkDetector — tells whether an icon is a drawing wrapped in a dark
 * outline or drop shadow (like Discord's white logo with its black rim).
 * Painted in a single color, such an icon must leave that rim out, or the
 * rim takes the color too and the icon looks swollen, with a glow around it.
 */
export class InkDetector {
    private readonly cache = new Map<string, boolean>();

    hasDarkOutline(gicon: Gio.Icon | null): boolean {
        if (!gicon)
            return false;
        const key = this.keyOf(gicon);
        if (key === null)
            return false;
        const known = this.cache.get(key);
        if (known !== undefined)
            return known;
        const pixbuf = this.load(gicon);
        const outlined = pixbuf ? this.outlined(pixbuf) : false;
        if (this.cache.size >= CACHE_LIMIT)
            this.cache.clear();
        this.cache.set(key, outlined);
        return outlined;
    }

    /** True when the icon's dark pixels form a rim around a lighter drawing. */
    outlined(pixbuf: GdkPixbuf.Pixbuf): boolean {
        if (!pixbuf.get_has_alpha() || pixbuf.get_n_channels() !== 4 || pixbuf.get_bits_per_sample() !== 8)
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
