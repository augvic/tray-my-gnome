import Gettext from 'gettext';
import Gio from 'gi://Gio';

/** Interface languages shipped with the extension; '' follows the system. */
export const LANGUAGES = ['', 'en', 'pt_BR', 'pt', 'es', 'fr', 'it', 'ru'] as const;
export type LanguageCode = (typeof LANGUAGES)[number];

/** Magic number at the start of every compiled gettext catalog (.mo). */
const MO_MAGIC = 0x950412de;

/**
 * Translator — turns English UI texts into the user's language. By
 * default it is GNOME's own gettext (the system language); when the user
 * picks a language in the preferences it reads that language's compiled
 * catalog (.mo) from the extension's locale folder instead, without
 * touching the language of the rest of GNOME.
 */
export class Translator {
    private catalog: Map<string, string> | null = null;

    constructor(
        /** `<extension>/locale`, holding `<lang>/LC_MESSAGES/<domain>.mo`. */
        private readonly localeDir: string,
        private readonly domain: string,
    ) {}

    /** '' = system language; 'en' = the English source texts; anything else = that catalog. */
    setLanguage(code: string): void {
        if (code === '') {
            this.catalog = null;
            return;
        }
        this.catalog = code === 'en' ? new Map() : this.load(code) ?? new Map();
    }

    gettext(text: string): string {
        if (!this.catalog)
            return Gettext.dgettext(this.domain, text);
        return this.catalog.get(text) ?? text;
    }

    /** Reads a .mo file (GNU gettext's binary catalog: header, then two offset tables). */
    private load(code: string): Map<string, string> | null {
        const path = `${this.localeDir}/${code}/LC_MESSAGES/${this.domain}.mo`;
        let bytes: Uint8Array;
        try {
            [, bytes] = Gio.File.new_for_path(path).load_contents(null);
        } catch {
            return null;
        }
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const littleEndian = view.getUint32(0, true) === MO_MAGIC;
        if (!littleEndian && view.getUint32(0, false) !== MO_MAGIC)
            return null;

        const count = view.getUint32(8, littleEndian);
        const originals = view.getUint32(12, littleEndian);
        const translations = view.getUint32(16, littleEndian);
        const decoder = new TextDecoder('utf-8');
        const read = (table: number, index: number): string => {
            const length = view.getUint32(table + index * 8, littleEndian);
            const offset = view.getUint32(table + index * 8 + 4, littleEndian);
            return decoder.decode(bytes.subarray(offset, offset + length));
        };

        const catalog = new Map<string, string>();
        for (let index = 0; index < count; index++) {
            // Plural entries hold "singular\0plural"; the UI only uses singulars.
            const original = read(originals, index).split('\0')[0] ?? '';
            const translation = read(translations, index).split('\0')[0] ?? '';
            if (original !== '' && translation !== '')
                catalog.set(original, translation);
        }
        return catalog;
    }
}

let active: Translator | null = null;

/**
 * Makes `translator` the one `_()` uses. Called by each composition root
 * (shell and preferences run in different processes, each with its own).
 */
export function useTranslator(translator: Translator | null): void {
    active = translator;
}

/**
 * Marks and translates a UI text (`_` is gettext's conventional name, the
 * keyword `make pot` extracts). Before a translator is active it returns
 * the English text.
 */
export function _(text: string): string {
    return active ? active.gettext(text) : text;
}
