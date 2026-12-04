import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type { ItemKind, KnownItem, OverridesCodec } from '../configuration/index.js';
import type { Logger } from '../logger/index.js';
import type { IconPreview } from '../status_notifier_watcher/index.js';

/** The subset of Gio.Settings the catalog reads and writes (abstract contract). */
export interface CatalogStore {
    get_string(key: string): string;
    set_string(key: string, value: string): boolean;
}

const SETTINGS_KEY = 'known-items';
/** Icons often change several times while an app starts: save once things settle. */
const SAVE_DELAY_MS = 1000;

/**
 * ItemCatalog — remembers every icon the tray has shown, with a name and a
 * picture, so the preferences (another process) can list them and let the
 * user configure icons whose apps are not even running right now.
 */
export class ItemCatalog {
    /** Entries changed since the last save, by key. */
    private readonly pending = new Map<string, KnownItem>();
    private readonly writtenImages = new Map<string, string>();
    private saveSource = 0;

    constructor(
        private readonly store: CatalogStore,
        private readonly codec: OverridesCodec,
        /** Where pictures sent as raw pixels are saved as PNG files (user cache, not the repository). */
        private readonly imageDirectory: string,
        private readonly logger: Logger,
    ) {}

    remember(key: string, title: string, preview: IconPreview | null, kind: ItemKind = 'tray'): void {
        const icon = preview ? this.iconReference(key, preview) : '';
        const existing = this.pending.get(key) ?? this.stored().find(item => item.key === key);
        const updated: KnownItem = { key, kind, title, icon: icon !== '' ? icon : existing?.icon ?? '' };
        if (existing && existing.title === updated.title && existing.icon === updated.icon && existing.kind === kind)
            return;
        this.pending.set(key, updated);
        this.scheduleSave();
    }

    destroy(): void {
        if (this.saveSource) {
            GLib.source_remove(this.saveSource);
            this.save();
        }
        this.saveSource = 0;
    }

    private iconReference(key: string, preview: IconPreview): string {
        switch (preview.kind) {
        case 'name':
            return preview.name;
        case 'file':
            // Files in /tmp (Electron) disappear with the app: keep a copy.
            return preview.path.startsWith('/tmp/') ? this.copyImage(key, preview.path) : preview.path;
        case 'png':
            return this.writeImage(key, preview.bytes);
        }
    }

    private copyImage(key: string, path: string): string {
        try {
            const [, bytes] = Gio.File.new_for_path(path).load_contents(null);
            return this.writeImage(key, bytes);
        } catch {
            return '';
        }
    }

    private writeImage(key: string, bytes: Uint8Array): string {
        const checksum = GLib.compute_checksum_for_data(GLib.ChecksumType.MD5, bytes) ?? '';
        const name = GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, key, -1) ?? 'icon';
        const path = `${this.imageDirectory}/${name}.png`;
        if (this.writtenImages.get(key) === checksum)
            return path;
        try {
            GLib.mkdir_with_parents(this.imageDirectory, 0o755);
            Gio.File.new_for_path(path).replace_contents(bytes, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
            this.writtenImages.set(key, checksum);
            return path;
        } catch (error) {
            this.logger.error(`Could not save the picture of "${key}"`, error);
            return '';
        }
    }

    private scheduleSave(): void {
        if (this.saveSource)
            return;
        this.saveSource = GLib.timeout_add(GLib.PRIORITY_LOW, SAVE_DELAY_MS, () => {
            this.saveSource = 0;
            this.save();
            return GLib.SOURCE_REMOVE;
        });
    }

    private save(): void {
        // The preferences edit this list too ("Forget"): merge the changes, never overwrite it.
        const merged = this.stored().map(item => this.pending.get(item.key) ?? item);
        for (const item of this.pending.values()) {
            if (!merged.some(entry => entry.key === item.key))
                merged.push(item);
        }
        this.pending.clear();
        this.store.set_string(SETTINGS_KEY, this.codec.formatKnownItems(merged));
    }

    private stored(): KnownItem[] {
        return this.codec.parseKnownItems(this.store.get_string(SETTINGS_KEY));
    }
}
