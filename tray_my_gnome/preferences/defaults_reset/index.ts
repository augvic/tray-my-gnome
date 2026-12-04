import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import { _ } from '../../translator/index.js';

/** What a reset button asks before acting, and what it then does. */
export interface ResetAction {
    readonly heading: string;
    readonly body: string;
    readonly restore: () => void;
}

/**
 * DefaultsReset — a "Restore defaults" button that, after confirmation,
 * puts something back to its original values (every icon, or one icon).
 */
export class DefaultsReset {
    build(action: ResetAction): Adw.ButtonRow {
        const row = new Adw.ButtonRow({
            title: _('Restore defaults'),
            start_icon_name: 'edit-undo-symbolic',
        });
        row.add_css_class('destructive-action');
        this.showWholeTitle(row);
        row.connect('activated', () => this.confirm(row, action));
        return row;
    }

    /**
     * A button row cuts a long title with "…". It spans the whole window,
     * so the title always fits on one line: keep it whole, never cut.
     */
    private showWholeTitle(widget: Gtk.Widget): void {
        for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
            if (child instanceof Gtk.Label)
                child.set_ellipsize(Pango.EllipsizeMode.NONE);
            this.showWholeTitle(child);
        }
    }

    private confirm(parent: Gtk.Widget, action: ResetAction): void {
        const dialog = new Adw.AlertDialog({ heading: action.heading, body: action.body });
        dialog.add_response('cancel', _('Cancel'));
        dialog.add_response('restore', _('Restore'));
        dialog.set_response_appearance('restore', Adw.ResponseAppearance.DESTRUCTIVE);
        dialog.set_default_response('cancel');
        dialog.set_close_response('cancel');
        dialog.connect('response', (_dialog: Adw.AlertDialog, response: string) => {
            if (response === 'restore')
                action.restore();
        });
        dialog.present(parent);
    }
}
