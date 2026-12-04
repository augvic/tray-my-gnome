import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type { Logger } from '../../../logger/index.js';
import { SessionBus } from '../../../session_bus/index.js';

const INTERFACE = 'com.canonical.dbusmenu';
/** Many menu changes arrive in bursts: wait this long before reading the menu again. */
const RELOAD_DELAY_MS = 60;

export type ToggleType = 'checkmark' | 'radio' | '';

/** One entry of an app's menu, already read from the com.canonical.dbusmenu properties. */
export interface MenuNode {
    readonly id: number;
    readonly type: 'standard' | 'separator';
    readonly label: string;
    readonly enabled: boolean;
    readonly visible: boolean;
    readonly iconName: string;
    readonly iconData: Uint8Array | null;
    readonly toggleType: ToggleType;
    /** 1 = on, 0 = off, -1 = undetermined. */
    readonly toggleState: number;
    readonly isSubmenu: boolean;
    readonly children: readonly MenuNode[];
}

export type MenuListener = (root: MenuNode) => void;

type RawLayout = [number, Record<string, unknown>, RawLayout[]];

/**
 * DbusMenu — client of an app's menu (com.canonical.dbusmenu): keeps an
 * up-to-date tree of its entries and sends back what the user does with them.
 */
export class DbusMenu {
    private root: MenuNode | null = null;
    private readonly listeners: MenuListener[] = [];
    private readonly cancellable = new Gio.Cancellable();
    private subscription = 0;
    private reloadSource = 0;

    constructor(
        private readonly bus: SessionBus,
        private readonly busName: string,
        readonly objectPath: string,
        private readonly logger: Logger,
    ) {}

    get layout(): MenuNode | null {
        return this.root;
    }

    start(): void {
        this.subscription = this.bus.subscribe(this.busName, INTERFACE, this.objectPath, signalName => {
            if (signalName === 'LayoutUpdated' || signalName === 'ItemsPropertiesUpdated')
                this.scheduleReload();
        });
        void this.reload();
    }

    onChanged(listener: MenuListener): void {
        this.listeners.push(listener);
    }

    /** Tells the app a (sub)menu is about to open; it may fill it in right then. */
    async aboutToShow(id: number): Promise<void> {
        try {
            const reply = await this.bus.call(this.busName, this.objectPath, INTERFACE, 'AboutToShow',
                new GLib.Variant('(i)', [id]), '(b)', this.cancellable);
            const [needsUpdate] = reply.deepUnpack() as [boolean];
            if (needsUpdate)
                await this.reload();
        } catch (error) {
            // Optional for apps: plenty of them do not implement it.
            if (!SessionBus.isCancelled(error) && !SessionBus.isUnknownMethod(error))
                this.logger.warn(`AboutToShow failed for ${this.busName}${this.objectPath}: ${String(error)}`);
        }
    }

    sendEvent(id: number, eventId: 'clicked' | 'opened' | 'closed', timestamp: number): void {
        const parameters = new GLib.Variant('(isvu)', [id, eventId, new GLib.Variant('i', 0), timestamp]);
        this.bus.call(this.busName, this.objectPath, INTERFACE, 'Event', parameters, null, this.cancellable)
            .catch(error => {
                if (!SessionBus.isCancelled(error))
                    this.logger.warn(`Menu event "${eventId}" failed for ${this.busName}: ${String(error)}`);
            });
    }

    destroy(): void {
        this.cancellable.cancel();
        if (this.subscription)
            this.bus.unsubscribe(this.subscription);
        if (this.reloadSource)
            GLib.source_remove(this.reloadSource);
        this.subscription = 0;
        this.reloadSource = 0;
        this.listeners.length = 0;
    }

    private scheduleReload(): void {
        if (this.reloadSource)
            return;
        this.reloadSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RELOAD_DELAY_MS, () => {
            this.reloadSource = 0;
            void this.reload();
            return GLib.SOURCE_REMOVE;
        });
    }

    private async reload(): Promise<void> {
        try {
            const reply = await this.bus.call(this.busName, this.objectPath, INTERFACE, 'GetLayout',
                new GLib.Variant('(iias)', [0, -1, []]), '(u(ia{sv}av))', this.cancellable);
            const [, layout] = reply.recursiveUnpack() as [number, RawLayout];
            this.root = this.toNode(layout);
            for (const listener of this.listeners)
                listener(this.root);
        } catch (error) {
            if (!SessionBus.isCancelled(error))
                this.logger.warn(`Could not read the menu of ${this.busName}${this.objectPath}: ${String(error)}`);
        }
    }

    private toNode([id, properties, children]: RawLayout): MenuNode {
        const text = (key: string, fallback: string): string =>
            typeof properties[key] === 'string' ? properties[key] : fallback;
        const flag = (key: string, fallback: boolean): boolean =>
            typeof properties[key] === 'boolean' ? properties[key] : fallback;
        const toggleType = text('toggle-type', '');
        const iconData = properties['icon-data'];
        const childNodes = children.map(child => this.toNode(child));
        return {
            id,
            type: text('type', 'standard') === 'separator' ? 'separator' : 'standard',
            label: text('label', ''),
            enabled: flag('enabled', true),
            visible: flag('visible', true),
            iconName: text('icon-name', ''),
            iconData: iconData instanceof Uint8Array && iconData.length > 0 ? iconData : null,
            toggleType: toggleType === 'checkmark' || toggleType === 'radio' ? toggleType : '',
            toggleState: typeof properties['toggle-state'] === 'number' ? properties['toggle-state'] : -1,
            isSubmenu: text('children-display', '') === 'submenu' || childNodes.length > 0,
            children: childNodes,
        };
    }
}
