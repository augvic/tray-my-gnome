import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type { Logger } from '../../logger/index.js';
import { SessionBus } from '../../session_bus/index.js';
import { DbusMenu } from './dbus_menu/index.js';
import { IconResolver, type IconSource, type Pixmap, type ResolvedIcon } from './icon_resolver/index.js';

const INTERFACE = 'org.kde.StatusNotifierItem';
/** Apps announce changes one signal at a time (icon, then title…): read them together. */
const REFRESH_DELAY_MS = 40;

export type ItemStatus = 'Active' | 'Passive' | 'NeedsAttention';

/** What the app currently says about its icon. */
export interface ItemProperties {
    readonly id: string;
    readonly title: string;
    readonly status: ItemStatus;
    readonly icon: IconSource;
    readonly attentionIcon: IconSource;
    readonly menuPath: string;
    readonly itemIsMenu: boolean;
    readonly label: string;
    readonly tooltip: string;
}

export type ItemListener = (item: StatusNotifierItem) => void;

/**
 * StatusNotifierItem — one app's tray icon, living in that app's process:
 * reads its properties, follows its change signals, and forwards clicks
 * and scrolls back to it.
 */
export class StatusNotifierItem {
    /** busName + objectPath: unique for as long as the app runs. */
    readonly uniqueId: string;
    private props: ItemProperties | null = null;
    private processName = '';
    private menuClient: DbusMenu | null = null;
    private readonly listeners: ItemListener[] = [];
    private readonly cancellable = new Gio.Cancellable();
    private readonly icons = new IconResolver();
    private signalId = 0;
    private refreshSource = 0;
    private supportsAyatanaSecondary: boolean | null = null;
    private supportsActivationToken: boolean | null = null;

    constructor(
        private readonly bus: SessionBus,
        readonly busName: string,
        readonly objectPath: string,
        private readonly logger: Logger,
    ) {
        this.uniqueId = `${busName}${objectPath}`;
    }

    /** Reads everything once; rejects when there is no tray icon at that address. */
    async load(): Promise<void> {
        this.props = await this.fetch();
        this.processName = await this.readProcessName();
        this.signalId = this.bus.subscribe(this.busName, INTERFACE, this.objectPath, () => this.scheduleRefresh());
        this.syncMenu();
    }

    get properties(): ItemProperties {
        if (!this.props)
            throw new Error('StatusNotifierItem used before load()');
        return this.props;
    }

    /**
     * The name the user's settings for this icon are stored under. Stable
     * across restarts: the app's own id, or its program name when the id
     * is missing.
     */
    get key(): string {
        const id = this.props?.id.trim() ?? '';
        if (id !== '')
            return id;
        return this.processName !== '' ? this.processName : this.busName;
    }

    /** A human name for the preferences. */
    get displayName(): string {
        const props = this.props;
        const candidates = [props?.title, props?.tooltip, props?.id, this.processName];
        return candidates.find(text => text && text.trim() !== '')?.trim() ?? this.busName;
    }

    get menu(): DbusMenu | null {
        return this.menuClient;
    }

    onChanged(listener: ItemListener): void {
        this.listeners.push(listener);
    }

    /** The icon to draw now (the attention icon while the app asks for attention). */
    resolveIcon(size: number): ResolvedIcon | null {
        const props = this.properties;
        if (props.status === 'NeedsAttention') {
            const attention = this.icons.resolve(props.attentionIcon, size);
            if (attention)
                return attention;
        }
        return this.icons.resolve(props.icon, size);
    }

    resolveThemeIcon(name: string): ResolvedIcon {
        return this.icons.fromThemeName(name);
    }

    /** Primary action (usually: show the app's window). Resolves false if the app has none. */
    async activate(x: number, y: number, timestamp: number): Promise<boolean> {
        try {
            await this.provideActivationToken(timestamp);
            await this.callItem('Activate', new GLib.Variant('(ii)', [x, y]));
            return true;
        } catch (error) {
            if (SessionBus.isUnknownMethod(error))
                return false;
            this.report('Activate', error);
            return true;
        }
    }

    async secondaryActivate(x: number, y: number, timestamp: number): Promise<void> {
        try {
            await this.provideActivationToken(timestamp);
            if (this.supportsAyatanaSecondary !== false) {
                try {
                    await this.callItem('XAyatanaSecondaryActivate', new GLib.Variant('(u)', [timestamp]));
                    this.supportsAyatanaSecondary = true;
                    return;
                } catch (error) {
                    if (!SessionBus.isUnknownMethod(error))
                        throw error;
                    this.supportsAyatanaSecondary = false;
                }
            }
            await this.callItem('SecondaryActivate', new GLib.Variant('(ii)', [x, y]));
        } catch (error) {
            this.report('SecondaryActivate', error);
        }
    }

    /** Asks the app to show its own menu (for apps without a D-Bus menu). */
    contextMenu(x: number, y: number): void {
        this.callItem('ContextMenu', new GLib.Variant('(ii)', [x, y])).catch(error => this.report('ContextMenu', error));
    }

    scroll(delta: number, orientation: 'vertical' | 'horizontal'): void {
        this.callItem('Scroll', new GLib.Variant('(is)', [delta, orientation])).catch(error => this.report('Scroll', error));
    }

    destroy(): void {
        this.cancellable.cancel();
        if (this.signalId)
            this.bus.unsubscribe(this.signalId);
        if (this.refreshSource)
            GLib.source_remove(this.refreshSource);
        this.signalId = 0;
        this.refreshSource = 0;
        this.menuClient?.destroy();
        this.menuClient = null;
        this.listeners.length = 0;
    }

    private callItem(method: string, parameters: GLib.Variant): Promise<GLib.Variant> {
        return this.bus.call(this.busName, this.objectPath, INTERFACE, method, parameters, null, this.cancellable);
    }

    /**
     * On Wayland an app may only raise its window with a token from the
     * compositor; without one, a click would only flash its dock entry.
     */
    private async provideActivationToken(timestamp: number): Promise<void> {
        if (this.supportsActivationToken === false)
            return;
        const context = global.create_app_launch_context(timestamp, -1);
        const token = context.get_startup_notify_id(null, []);
        if (!token)
            return;
        try {
            await this.callItem('ProvideXdgActivationToken', new GLib.Variant('(s)', [token]));
            this.supportsActivationToken = true;
        } catch (error) {
            context.launch_failed(token);
            if (SessionBus.isUnknownMethod(error))
                this.supportsActivationToken = false;
            else
                throw error;
        }
    }

    private scheduleRefresh(): void {
        if (this.refreshSource)
            return;
        this.refreshSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REFRESH_DELAY_MS, () => {
            this.refreshSource = 0;
            void this.refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    private async refresh(): Promise<void> {
        try {
            this.props = await this.fetch();
            this.syncMenu();
            for (const listener of this.listeners)
                listener(this);
        } catch (error) {
            this.report('GetAll', error);
        }
    }

    /** Creates, replaces or drops the menu client when the app's menu address changes. */
    private syncMenu(): void {
        const path = this.properties.menuPath;
        if (this.menuClient?.objectPath === path)
            return;
        this.menuClient?.destroy();
        this.menuClient = null;
        if (path !== '' && path !== '/') {
            this.menuClient = new DbusMenu(this.bus, this.busName, path, this.logger);
            this.menuClient.start();
        }
    }

    private async fetch(): Promise<ItemProperties> {
        const raw = await this.bus.getAllProperties(this.busName, this.objectPath, INTERFACE, this.cancellable);
        const text = (key: string): string => (typeof raw[key] === 'string' ? raw[key] : '');
        const status = text('Status');
        const themePath = text('IconThemePath');
        return {
            id: text('Id'),
            title: text('Title'),
            status: status === 'Passive' || status === 'NeedsAttention' ? status : 'Active',
            icon: { name: text('IconName'), themePath, pixmaps: this.pixmaps(raw['IconPixmap']) },
            attentionIcon: { name: text('AttentionIconName'), themePath, pixmaps: this.pixmaps(raw['AttentionIconPixmap']) },
            menuPath: text('Menu'),
            itemIsMenu: raw['ItemIsMenu'] === true,
            label: text('XAyatanaLabel'),
            tooltip: this.tooltipTitle(raw['ToolTip']),
        };
    }

    private pixmaps(value: unknown): Pixmap[] {
        if (!Array.isArray(value))
            return [];
        const result: Pixmap[] = [];
        for (const entry of value) {
            if (!Array.isArray(entry))
                continue;
            const [width, height, data] = entry as unknown[];
            if (typeof width === 'number' && typeof height === 'number' && data instanceof Uint8Array)
                result.push({ width, height, data });
        }
        return result;
    }

    /** ToolTip is (icon name, icon pixmaps, title, description). */
    private tooltipTitle(value: unknown): string {
        if (!Array.isArray(value))
            return '';
        const title: unknown = value[2];
        return typeof title === 'string' ? title : '';
    }

    private async readProcessName(): Promise<string> {
        try {
            const pid = await this.bus.processId(this.busName, this.cancellable);
            const [, bytes] = Gio.File.new_for_path(`/proc/${pid}/comm`).load_contents(null);
            return new TextDecoder().decode(bytes).trim();
        } catch {
            return '';
        }
    }

    private report(what: string, error: unknown): void {
        if (!SessionBus.isCancelled(error))
            this.logger.warn(`${what} failed for "${this.key}": ${String(error)}`);
    }
}

export type { MenuNode, ToggleType } from './dbus_menu/index.js';
export { DbusMenu } from './dbus_menu/index.js';
export type { ResolvedIcon, IconPreview } from './icon_resolver/index.js';
