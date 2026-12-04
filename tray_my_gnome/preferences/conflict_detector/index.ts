import Gio from 'gi://Gio';

/** Extensions that also own org.kde.StatusNotifierWatcher: only one tray can run at a time. */
const CONFLICTING_EXTENSIONS = ['appindicatorsupport@rgcjonas.gmail.com', 'ubuntu-appindicators@ubuntu.com'];

/**
 * ConflictDetector — tells whether another tray extension is enabled
 * (which would keep the icons for itself) and can turn it off.
 */
export class ConflictDetector {
    private readonly shell = new Gio.Settings({ schema_id: 'org.gnome.shell' });

    enabledConflicts(): string[] {
        const enabled = this.shell.get_strv('enabled-extensions');
        const disabled = this.shell.get_strv('disabled-extensions');
        return CONFLICTING_EXTENSIONS.filter(uuid => enabled.includes(uuid) && !disabled.includes(uuid));
    }

    disable(uuids: readonly string[]): void {
        this.shell.set_strv('enabled-extensions', this.shell.get_strv('enabled-extensions').filter(uuid => !uuids.includes(uuid)));
        const disabled = this.shell.get_strv('disabled-extensions');
        this.shell.set_strv('disabled-extensions', [...disabled, ...uuids.filter(uuid => !disabled.includes(uuid))]);
    }
}
