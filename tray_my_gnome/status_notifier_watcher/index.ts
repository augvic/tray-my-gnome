import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type { Logger } from '../logger/index.js';
import { SessionBus } from '../session_bus/index.js';
import type { ItemDiscovery } from './item_discovery/index.js';
import { StatusNotifierItem } from './status_notifier_item/index.js';

const WATCHER_NAME = 'org.kde.StatusNotifierWatcher';
const WATCHER_PATH = '/StatusNotifierWatcher';
const DEFAULT_ITEM_PATH = '/StatusNotifierItem';
/** Apps re-register by themselves when the watcher appears; look for the rest a bit later. */
const DISCOVERY_DELAY_MS = 1500;

const WATCHER_XML = `
<node>
  <interface name="org.kde.StatusNotifierWatcher">
    <method name="RegisterStatusNotifierItem"><arg name="service" type="s" direction="in"/></method>
    <method name="RegisterStatusNotifierHost"><arg name="service" type="s" direction="in"/></method>
    <property name="RegisteredStatusNotifierItems" type="as" access="read"/>
    <property name="IsStatusNotifierHostRegistered" type="b" access="read"/>
    <property name="ProtocolVersion" type="i" access="read"/>
    <signal name="StatusNotifierItemRegistered"><arg type="s"/></signal>
    <signal name="StatusNotifierItemUnregistered"><arg type="s"/></signal>
    <signal name="StatusNotifierHostRegistered"/>
    <signal name="StatusNotifierHostUnregistered"/>
  </interface>
</node>`;

export type ItemEventListener = (item: StatusNotifierItem) => void;

interface Registration {
    readonly item: StatusNotifierItem;
    /** What the app registered with, reported back to anyone asking the watcher. */
    readonly service: string;
    readonly vanishWatches: number[];
}

/**
 * StatusNotifierWatcher — the tray's front door on the session bus. Apps
 * register their icons here (org.kde.StatusNotifierWatcher); each one
 * becomes a StatusNotifierItem that lives until its app goes away.
 */
export class StatusNotifierWatcher {
    private readonly registrations = new Map<string, Registration>();
    private readonly pending = new Set<string>();
    private readonly addedListeners: ItemEventListener[] = [];
    private readonly removedListeners: ItemEventListener[] = [];
    private readonly cancellable = new Gio.Cancellable();
    private exported: Gio.DBusExportedObject | null = null;
    private ownerId = 0;
    private discoverySource = 0;

    constructor(
        private readonly bus: SessionBus,
        private readonly discovery: ItemDiscovery,
        private readonly logger: Logger,
    ) {}

    onItemAdded(listener: ItemEventListener): void {
        this.addedListeners.push(listener);
    }

    onItemRemoved(listener: ItemEventListener): void {
        this.removedListeners.push(listener);
    }

    start(): void {
        this.exported = Gio.DBusExportedObject.wrapJSObject(WATCHER_XML, this.dbusImplementation());
        this.exported.export(this.bus.raw, WATCHER_PATH);
        this.ownerId = Gio.bus_own_name_on_connection(this.bus.raw, WATCHER_NAME, Gio.BusNameOwnerFlags.NONE,
            () => this.onNameAcquired(),
            () => this.logger.warn(`Could not own ${WATCHER_NAME}: another tray (such as the AppIndicator extension) is running. Disable it to see icons here.`));
    }

    destroy(): void {
        this.cancellable.cancel();
        if (this.discoverySource)
            GLib.source_remove(this.discoverySource);
        this.discoverySource = 0;
        for (const id of [...this.registrations.keys()])
            this.unregister(id);
        if (this.exported) {
            try {
                this.exported.emit_signal('StatusNotifierHostUnregistered', new GLib.Variant('()', []));
            } catch {
                // Nobody listening is fine.
            }
            this.exported.unexport();
            this.exported = null;
        }
        if (this.ownerId)
            Gio.bus_unown_name(this.ownerId);
        this.ownerId = 0;
        this.addedListeners.length = 0;
        this.removedListeners.length = 0;
    }

    /** The object exported on the bus: method and property names follow the D-Bus interface. */
    private dbusImplementation(): object {
        const registrations = this.registrations;
        return {
            RegisterStatusNotifierItemAsync: (parameters: [string], invocation: Gio.DBusMethodInvocation): void => {
                void this.onRegisterRequest(parameters[0], invocation);
            },
            RegisterStatusNotifierHostAsync: (_parameters: [string], invocation: Gio.DBusMethodInvocation): void => {
                // This shell is the only host; there is nothing to do for others.
                invocation.return_value(null);
            },
            get RegisteredStatusNotifierItems(): string[] {
                return [...registrations.values()].map(registration => registration.service);
            },
            IsStatusNotifierHostRegistered: true,
            ProtocolVersion: 0,
        };
    }

    private onNameAcquired(): void {
        this.logger.info(`Owning ${WATCHER_NAME}`);
        this.exported?.emit_signal('StatusNotifierHostRegistered', new GLib.Variant('()', []));
        this.discoverySource = GLib.timeout_add(GLib.PRIORITY_LOW, DISCOVERY_DELAY_MS, () => {
            this.discoverySource = 0;
            void this.discover();
            return GLib.SOURCE_REMOVE;
        });
    }

    private async discover(): Promise<void> {
        try {
            for (const address of await this.discovery.find(this.cancellable))
                await this.register(address.busName, address.objectPath, address.busName);
        } catch (error) {
            if (!SessionBus.isCancelled(error))
                this.logger.error('Looking for existing tray icons failed', error);
        }
    }

    /**
     * Apps disagree on what they send: KDE/Qt a bus name, Ayatana an object
     * path (the bus name is then the caller), Electron "name/path".
     */
    private async onRegisterRequest(service: string, invocation: Gio.DBusMethodInvocation): Promise<void> {
        const sender = invocation.get_sender() ?? '';
        let busName = service;
        let objectPath = DEFAULT_ITEM_PATH;
        const slash = service.indexOf('/');
        if (slash === 0) {
            busName = sender;
            objectPath = service;
        } else if (slash > 0) {
            busName = service.slice(0, slash);
            objectPath = service.slice(slash);
        }
        if (busName === '' || !Gio.dbus_is_name(busName) || !GLib.Variant.is_object_path(objectPath)) {
            invocation.return_dbus_error('org.freedesktop.DBus.Error.InvalidArgs', `Invalid tray icon "${service}"`);
            return;
        }
        invocation.return_value(null);
        await this.register(busName, objectPath, service);
    }

    private async register(name: string, objectPath: string, service: string): Promise<void> {
        let uniqueName = name;
        try {
            if (!name.startsWith(':'))
                uniqueName = await this.bus.nameOwner(name, this.cancellable);
        } catch {
            return;
        }
        const id = `${uniqueName}${objectPath}`;
        if (this.registrations.has(id) || this.pending.has(id))
            return;
        this.pending.add(id);

        const item = new StatusNotifierItem(this.bus, uniqueName, objectPath, this.logger);
        try {
            await item.load();
        } catch (error) {
            this.pending.delete(id);
            item.destroy();
            if (!SessionBus.isCancelled(error))
                this.logger.warn(`Ignoring tray icon at ${id}: ${String(error)}`);
            return;
        }
        this.pending.delete(id);
        if (this.cancellable.is_cancelled()) {
            item.destroy();
            return;
        }

        const names = name === uniqueName ? [uniqueName] : [uniqueName, name];
        const vanishWatches = names.map(watched => this.bus.watchVanish(watched, () => this.unregister(id)));
        this.registrations.set(id, { item, service, vanishWatches });
        this.logger.info(`Tray icon added: ${item.key} (${id})`);
        this.exported?.emit_signal('StatusNotifierItemRegistered', new GLib.Variant('(s)', [service]));
        for (const listener of this.addedListeners)
            listener(item);
    }

    private unregister(id: string): void {
        const registration = this.registrations.get(id);
        if (!registration)
            return;
        this.registrations.delete(id);
        for (const watch of registration.vanishWatches)
            this.bus.unsubscribe(watch);
        for (const listener of this.removedListeners)
            listener(registration.item);
        try {
            this.exported?.emit_signal('StatusNotifierItemUnregistered', new GLib.Variant('(s)', [registration.service]));
        } catch {
            // Nobody listening is fine.
        }
        registration.item.destroy();
    }
}

export { ItemDiscovery } from './item_discovery/index.js';
export { DbusMenu, StatusNotifierItem } from './status_notifier_item/index.js';
export type { IconPreview, MenuNode, ResolvedIcon, ToggleType } from './status_notifier_item/index.js';
