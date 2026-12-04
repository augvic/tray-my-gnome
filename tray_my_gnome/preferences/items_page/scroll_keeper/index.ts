import type Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

/**
 * ScrollKeeper — keeps the main page where the user left it. Coming back
 * from an icon's page, GTK focuses the page's first button (at the top)
 * and scrolls there; for that moment the page does not follow the focus,
 * and the focus goes back to the row the user had opened.
 */
export class ScrollKeeper {
    private position = 0;

    remember(page: Adw.PreferencesPage): void {
        this.position = this.adjustment(page)?.get_value() ?? 0;
    }

    /** Before the page shows again: stop it from following the focus, and pin its position. */
    freeze(page: Adw.PreferencesPage): void {
        const viewport = this.find(page, Gtk.Viewport);
        viewport?.set_scroll_to_focus(false);
        this.adjustment(page)?.set_value(this.position);
    }

    /** Once it is shown: the position again (the content may have grown meanwhile), focus on `row`, normal scrolling back. */
    thaw(page: Adw.PreferencesPage, row: Gtk.Widget | null): void {
        this.adjustment(page)?.set_value(this.position);
        row?.grab_focus();
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.adjustment(page)?.set_value(this.position);
            this.find(page, Gtk.Viewport)?.set_scroll_to_focus(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    /** After rows were added or removed while the page is on screen. */
    restore(page: Adw.PreferencesPage): void {
        this.adjustment(page)?.set_value(this.position);
    }

    private adjustment(page: Adw.PreferencesPage): Gtk.Adjustment | null {
        return this.find(page, Gtk.ScrolledWindow)?.get_vadjustment() ?? null;
    }

    /** The page scrolls inside widgets it creates itself (no public accessor). */
    private find<T extends Gtk.Widget>(widget: Gtk.Widget, type: abstract new (...args: never[]) => T): T | null {
        if (widget instanceof type)
            return widget;
        for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
            const found = this.find(child, type);
            if (found)
                return found;
        }
        return null;
    }
}
