import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

/** How long a call to another app may take before it is given up, in milliseconds. */
const CALL_TIMEOUT_MS = 5000;

export type SignalHandler = (signalName: string, parameters: GLib.Variant, sender: string) => void;

/**
 * SessionBus — the extension's only way to talk to other processes: calls
 * methods, subscribes to signals and follows names on the D-Bus session bus.
 */
export class SessionBus {
    constructor(private readonly connection: Gio.DBusConnection) {}

    get raw(): Gio.DBusConnection {
        return this.connection;
    }

    get uniqueName(): string {
        return this.connection.get_unique_name() ?? '';
    }

    call(
        busName: string, objectPath: string, interfaceName: string, method: string,
        parameters: GLib.Variant | null, replyType: string | null, cancellable: Gio.Cancellable | null,
        timeoutMs: number = CALL_TIMEOUT_MS,
    ): Promise<GLib.Variant> {
        return new Promise((resolve, reject) => {
            this.connection.call(
                busName, objectPath, interfaceName, method, parameters,
                replyType === null ? null : new GLib.VariantType(replyType),
                Gio.DBusCallFlags.NO_AUTO_START, timeoutMs, cancellable,
                (_connection, result) => {
                    try {
                        resolve(this.connection.call_finish(result));
                    } catch (error) {
                        reject(error);
                    }
                });
        });
    }

    /** Subscribes to the signals of one interface at one object of one sender. */
    subscribe(sender: string | null, interfaceName: string, objectPath: string | null, handler: SignalHandler): number {
        return this.connection.signal_subscribe(
            sender, interfaceName, null, objectPath, null, Gio.DBusSignalFlags.NONE,
            (_connection, senderName, _path, _interface, signalName, parameters) =>
                handler(signalName, parameters, senderName ?? ''));
    }

    unsubscribe(id: number): void {
        this.connection.signal_unsubscribe(id);
    }

    /** Calls `onVanished` once `name` has no owner anymore (its process quit or released it). */
    watchVanish(name: string, onVanished: () => void): number {
        return this.connection.signal_subscribe(
            'org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged', '/org/freedesktop/DBus',
            name, Gio.DBusSignalFlags.NONE,
            (_connection, _sender, _path, _interface, _signal, parameters) => {
                const [, , newOwner] = parameters.deepUnpack() as [string, string, string];
                if (newOwner === '')
                    onVanished();
            });
    }

    async nameOwner(name: string, cancellable: Gio.Cancellable | null): Promise<string> {
        const reply = await this.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'GetNameOwner', new GLib.Variant('(s)', [name]), '(s)', cancellable);
        return (reply.deepUnpack() as [string])[0];
    }

    async listNames(cancellable: Gio.Cancellable | null): Promise<string[]> {
        const reply = await this.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'ListNames', null, '(as)', cancellable);
        return (reply.deepUnpack() as [string[]])[0];
    }

    async processId(name: string, cancellable: Gio.Cancellable | null): Promise<number> {
        const reply = await this.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
            'GetConnectionUnixProcessID', new GLib.Variant('(s)', [name]), '(u)', cancellable);
        return (reply.deepUnpack() as [number])[0];
    }

    /** Every property of `interfaceName` at an object, unpacked into plain values. */
    async getAllProperties(busName: string, objectPath: string, interfaceName: string,
        cancellable: Gio.Cancellable | null): Promise<Record<string, unknown>> {
        const reply = await this.call(busName, objectPath, 'org.freedesktop.DBus.Properties', 'GetAll',
            new GLib.Variant('(s)', [interfaceName]), '(a{sv})', cancellable);
        const [dictionary] = reply.recursiveUnpack() as [Record<string, unknown>];
        return dictionary;
    }

    static isCancelled(error: unknown): boolean {
        return error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
    }

    static isUnknownMethod(error: unknown): boolean {
        return error instanceof GLib.Error && error.matches(Gio.DBusError, Gio.DBusError.UNKNOWN_METHOD);
    }
}
