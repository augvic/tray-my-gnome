import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type { SessionBus } from '../../session_bus/index.js';

/** Where an item lives on the bus. */
export interface ItemAddress {
    readonly busName: string;
    readonly objectPath: string;
}

const DEFAULT_PATH = '/StatusNotifierItem';
const AYATANA_ROOT = '/org/ayatana/NotificationItem';
/** A probe of another process; most answer "no such object" right away. */
const PROBE_TIMEOUT_MS = 1000;
const WELL_KNOWN_PREFIXES = ['org.kde.StatusNotifierItem-', 'org.freedesktop.StatusNotifierItem-'];

/**
 * ItemDiscovery — finds tray icons that were created before the tray was
 * (an app started before the extension, or while another tray owned the
 * bus name) and that do not register again by themselves.
 */
export class ItemDiscovery {
    constructor(private readonly bus: SessionBus) {}

    async find(cancellable: Gio.Cancellable): Promise<ItemAddress[]> {
        const names = await this.bus.listNames(cancellable);
        const own = this.bus.uniqueName;
        const found: ItemAddress[] = [];

        const wellKnown = names.filter(name => WELL_KNOWN_PREFIXES.some(prefix => name.startsWith(prefix)));
        const owners = new Set<string>();
        for (const name of wellKnown) {
            found.push({ busName: name, objectPath: DEFAULT_PATH });
            try {
                owners.add(await this.bus.nameOwner(name, cancellable));
            } catch {
                // The app quit in the meantime.
            }
        }

        const connections = names.filter(name => name.startsWith(':') && name !== own && !owners.has(name));
        const probes = connections.map(name => this.probe(name, cancellable));
        for (const addresses of await Promise.all(probes))
            found.push(...addresses);
        return found;
    }

    private async probe(busName: string, cancellable: Gio.Cancellable): Promise<ItemAddress[]> {
        const addresses: ItemAddress[] = [];
        if (await this.hasItem(busName, DEFAULT_PATH, cancellable))
            addresses.push({ busName, objectPath: DEFAULT_PATH });
        for (const child of await this.children(busName, AYATANA_ROOT, cancellable)) {
            const path = `${AYATANA_ROOT}/${child}`;
            if (await this.hasItem(busName, path, cancellable))
                addresses.push({ busName, objectPath: path });
        }
        return addresses;
    }

    private async hasItem(busName: string, objectPath: string, cancellable: Gio.Cancellable): Promise<boolean> {
        try {
            await this.bus.call(busName, objectPath, 'org.freedesktop.DBus.Properties', 'Get',
                new GLib.Variant('(ss)', ['org.kde.StatusNotifierItem', 'Id']),
                null, cancellable, PROBE_TIMEOUT_MS);
            return true;
        } catch {
            return false;
        }
    }

    /** Names of the child objects below `objectPath`, read from its introspection XML. */
    private async children(busName: string, objectPath: string, cancellable: Gio.Cancellable): Promise<string[]> {
        try {
            const reply = await this.bus.call(busName, objectPath, 'org.freedesktop.DBus.Introspectable',
                'Introspect', null, '(s)', cancellable, PROBE_TIMEOUT_MS);
            const [xml] = reply.deepUnpack() as [string];
            return [...xml.matchAll(/<node\s+name="([^"]+)"/g)].map(match => match[1] ?? '').filter(name => name !== '');
        } catch {
            return [];
        }
    }
}
