import type Adw from 'gi://Adw';
import GLib from 'gi://GLib';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { OverridesCodec, SettingsMigration } from './configuration/index.js';
import {
    ColorPicker, ConflictDetector, DefaultsReset, IconPreview, ItemPage, ItemSettings, ItemsPage,
    Preferences, RowFactory, ScrollKeeper, StyleRows,
} from './preferences/index.js';
import { Translator, useTranslator } from './translator/index.js';

/** Composition root of the preferences runtime (a separate GTK process). */
export default class TrayMyGnomePreferences extends ExtensionPreferences {
    override async fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
        // System language through GNOME's gettext, or the language picked in the preferences.
        this.initTranslations();
        const settings = this.getSettings();
        const translator = new Translator(`${this.path}/locale`, 'tray-my-gnome');
        translator.setLanguage(settings.get_string('language'));
        useTranslator(translator);

        const codec = new OverridesCodec();
        new SettingsMigration(settings, codec).run();
        const rows = new RowFactory(settings);
        const styleRows = new StyleRows(rows, new ColorPicker());
        const itemSettings = new ItemSettings(settings, codec);
        const preview = new IconPreview();

        const reset = new DefaultsReset();

        const preferences = new Preferences(new ItemsPage(
            itemSettings, new ItemPage(itemSettings, styleRows, rows, preview, reset), preview, rows, reset, new ConflictDetector(), new ScrollKeeper()));
        preferences.fill(window);

        // A new language applies right away: rebuild the page in it (after the
        // selector that triggered the change has finished handling the click).
        const languageId = settings.connect('changed::language', () => {
            translator.setLanguage(settings.get_string('language'));
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                preferences.rebuild(window);
                return GLib.SOURCE_REMOVE;
            });
        });
        window.connect('close-request', () => {
            settings.disconnect(languageId);
            return false;
        });
    }
}
