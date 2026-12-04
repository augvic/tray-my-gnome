import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

/** One image of an item's icon as sent over D-Bus: ARGB32 pixels in network byte order. */
export interface Pixmap {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8Array;
}

/** What an icon is made from: a theme name, an image file, or raw pixels. */
export interface IconSource {
    readonly name: string;
    readonly themePath: string;
    readonly pixmaps: readonly Pixmap[];
}

/** How the preferences can show the same icon: a theme name, or a PNG to save. */
export type IconPreview =
    | { readonly kind: 'name'; readonly name: string }
    | { readonly kind: 'file'; readonly path: string }
    | { readonly kind: 'png'; readonly bytes: Uint8Array };

export interface ResolvedIcon {
    readonly gicon: Gio.Icon;
    readonly preview: IconPreview;
}

const IMAGE_EXTENSIONS = ['png', 'svg', 'xpm'] as const;

/**
 * IconResolver — turns what an app says its icon is into something the
 * shell can draw. Apps name a theme icon, point to their own icon folder
 * (Electron writes PNGs to /tmp) or send the pixels themselves.
 */
export class IconResolver {
    private readonly defaultTheme = new St.IconTheme();
    private lastPixmapKey = '';
    private lastPixmapIcon: ResolvedIcon | null = null;

    /** The best icon for `size` physical pixels, or null when the app gave nothing usable. */
    resolve(source: IconSource, size: number): ResolvedIcon | null {
        return this.fromName(source, size)
            ?? this.fromPixmaps(source.pixmaps, size)
            // Last resort: the theme may still know a fallback for it.
            ?? (source.name !== '' && !source.name.startsWith('/') ? this.fromThemeName(source.name) : null);
    }

    /** A theme icon name typed by the user. */
    fromThemeName(name: string): ResolvedIcon {
        return { gicon: Gio.ThemedIcon.new(name), preview: { kind: 'name', name } };
    }

    private fromName(source: IconSource, size: number): ResolvedIcon | null {
        const name = source.name;
        if (name === '')
            return null;
        if (name.startsWith('/'))
            return this.fromFile(name);
        if (source.themePath !== '') {
            const path = this.findInFolder(source.themePath, name, size);
            if (path)
                return this.fromFile(path);
        }
        if (this.defaultTheme.has_icon(name))
            return this.fromThemeName(name);
        return null;
    }

    /**
     * Reads the file into memory: apps often rewrite the same file with a
     * new picture, which a file icon (cached by its path) would never show.
     */
    private fromFile(path: string): ResolvedIcon | null {
        try {
            const [, bytes] = Gio.File.new_for_path(path).load_contents(null);
            return { gicon: Gio.BytesIcon.new(new GLib.Bytes(bytes)), preview: { kind: 'file', path } };
        } catch {
            return null;
        }
    }

    private findInFolder(folder: string, name: string, size: number): string | null {
        for (const extension of IMAGE_EXTENSIONS) {
            const direct = `${folder}/${name}.${extension}`;
            if (GLib.file_test(direct, GLib.FileTest.EXISTS))
                return direct;
        }
        const theme = new St.IconTheme();
        theme.append_search_path(folder);
        const info = theme.lookup_icon(name, size, St.IconLookupFlags.FORCE_SIZE);
        return info?.get_filename() ?? null;
    }

    private fromPixmaps(pixmaps: readonly Pixmap[], size: number): ResolvedIcon | null {
        const pixmap = this.pick(pixmaps, size);
        if (!pixmap)
            return null;
        const key = `${pixmap.width}x${pixmap.height}:${GLib.compute_checksum_for_data(GLib.ChecksumType.MD5, pixmap.data)}`;
        if (key === this.lastPixmapKey && this.lastPixmapIcon)
            return this.lastPixmapIcon;

        const png = this.encodePng(pixmap);
        if (!png)
            return null;
        this.lastPixmapKey = key;
        this.lastPixmapIcon = { gicon: Gio.BytesIcon.new(new GLib.Bytes(png)), preview: { kind: 'png', bytes: png } };
        return this.lastPixmapIcon;
    }

    /** The smallest image at least `size` wide, otherwise the largest one. */
    private pick(pixmaps: readonly Pixmap[], size: number): Pixmap | null {
        const valid = pixmaps.filter(p => p.width > 0 && p.height > 0 && p.data.length >= p.width * p.height * 4);
        if (valid.length === 0)
            return null;
        const sorted = [...valid].sort((a, b) => a.width - b.width);
        return sorted.find(p => p.width >= size) ?? sorted[sorted.length - 1] ?? null;
    }

    private encodePng(pixmap: Pixmap): Uint8Array | null {
        const { width, height, data } = pixmap;
        const rgba = new Uint8Array(width * height * 4);
        for (let i = 0; i < width * height * 4; i += 4) {
            rgba[i] = data[i + 1] ?? 0;
            rgba[i + 1] = data[i + 2] ?? 0;
            rgba[i + 2] = data[i + 3] ?? 0;
            rgba[i + 3] = data[i] ?? 0;
        }
        try {
            const pixbuf = GdkPixbuf.Pixbuf.new_from_bytes(
                new GLib.Bytes(rgba), GdkPixbuf.Colorspace.RGB, true, 8, width, height, width * 4);
            const [ok, buffer] = pixbuf.save_to_bufferv('png', [], []);
            return ok ? buffer : null;
        } catch {
            return null;
        }
    }
}
