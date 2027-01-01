import type { OverridesCodec } from '../overrides_codec/index.js';

/** The subset of Gio.Settings this component needs (abstract contract). */
export interface MigratableSettings {
    get_string(key: string): string;
    set_string(key: string, value: string): unknown;
    set_boolean(key: string, value: boolean): unknown;
    /** What the user set for the key, or null while it has its default value. */
    get_user_value(key: string): unknown;
}

/**
 * SettingsMigration — brings settings saved by older versions up to date.
 * Up to 1.0.5 each icon had its own "follow the text color" (up to 1.0.4,
 * "black and white"); it is one setting for every icon now, turned on
 * when any icon had it on.
 */
export class SettingsMigration {
    constructor(
        private readonly settings: MigratableSettings,
        private readonly codec: OverridesCodec,
    ) {}

    run(): void {
        const saved = this.settings.get_string('item-overrides');
        if (!this.codec.followedTextColor(saved))
            return;
        if (this.settings.get_user_value('follow-text-color') === null)
            this.settings.set_boolean('follow-text-color', true);
        // Written back without the old per-icon values, so this happens only once.
        this.settings.set_string('item-overrides', this.codec.formatOverrides(this.codec.parseOverrides(saved)));
    }
}
