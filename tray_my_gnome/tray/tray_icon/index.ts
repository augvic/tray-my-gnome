import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { textColorStyle, type BarTone } from '../../bar_tone/index.js';
import type { ColorFilter } from '../../color_filter/index.js';
import type { Configuration, IconStyle } from '../../configuration/index.js';
import type { ItemCatalog } from '../../item_catalog/index.js';
import type { DbusMenu, MenuNode, StatusNotifierItem } from '../../status_notifier_watcher/index.js';
import type { FrameStyler } from '../frame_styler/index.js';
import type { MenuRenderer } from './menu_renderer/index.js';

/**
 * TrayIcon — one app's icon in the top bar: draws it with the style the
 * user chose for it, opens the app's menu and forwards clicks and scrolls.
 */
export class TrayIcon {
    readonly actor: St.Button;
    private readonly icon: St.Icon;
    private readonly label: St.Label;
    private readonly content: St.BoxLayout;
    private readonly menu: PopupMenu.PopupMenu;
    private boundMenu: DbusMenu | null = null;
    private scrollRemainder = { x: 0, y: 0 };
    private destroyed = false;
    private menuDestroyed = false;

    constructor(
        readonly item: StatusNotifierItem,
        private readonly configuration: Configuration,
        private readonly catalog: ItemCatalog,
        private readonly renderer: MenuRenderer,
        private readonly menuManager: PopupMenu.PopupMenuManager,
        private readonly frame: FrameStyler,
        private readonly colors: ColorFilter,
        private readonly tone: BarTone,
    ) {
        this.icon = new St.Icon({ y_align: Clutter.ActorAlign.CENTER });
        this.label = new St.Label({ style_class: 'tray-my-gnome-label', y_align: Clutter.ActorAlign.CENTER });
        this.content = new St.BoxLayout({ y_align: Clutter.ActorAlign.CENTER });
        this.content.add_child(this.icon);
        this.content.add_child(this.label);
        this.actor = new St.Button({
            child: this.content,
            reactive: true,
            can_focus: true,
            track_hover: true,
            button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.MIDDLE | St.ButtonMask.SECONDARY,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.frame.prepare(this.actor);

        this.menu = new PopupMenu.PopupMenu(this.actor, 0.5, St.Side.TOP);
        Main.uiGroup.add_child(this.menu.actor);
        this.menu.actor.hide();
        this.menuManager.addMenu(this.menu);
        this.menu.connect('open-state-changed', (_menu: PopupMenu.PopupMenu, open: boolean) => this.onMenuOpenChanged(open));
        // The shell may tear the menu down first (e.g. while it shuts down).
        this.menu.connect('destroy', () => {
            this.menuDestroyed = true;
        });

        this.actor.connect('clicked', (_button: St.Button, button: number) => this.onClicked(button));
        this.actor.connect('scroll-event', (_actor: St.Button, event: Clutter.Event) => this.onScroll(event));
        this.item.onChanged(() => this.refresh());
        this.refresh();
    }

    get id(): string {
        return this.item.uniqueId;
    }

    get key(): string {
        return this.item.key;
    }

    /** Whether the icon should be on screen (the app may call it passive; the user may hide it). */
    get wanted(): boolean {
        const config = this.configuration.current;
        if (this.configuration.overrideFor(this.item.key).hidden)
            return false;
        return config.showPassiveItems || this.item.properties.status !== 'Passive';
    }

    /** Re-reads the app's state and the settings, and redraws. */
    refresh(): void {
        if (this.destroyed)
            return;
        const config = this.configuration.current;
        const style = textColorStyle(this.configuration.current.followTextColor, this.configuration.styleFor(this.item.key), this.tone.current, false);
        this.bindMenu();
        this.frame.apply(this.actor, config, style);
        this.icon.icon_size = style.iconSize;
        this.content.opacity = Math.round(style.opacity * 255);
        this.colors.apply(this.icon, style);
        this.updateIcon(style);
        const label = this.item.properties.label;
        this.label.text = label;
        this.label.visible = config.showLabels && label !== '';
        this.label.style = `padding-left: ${this.icon.visible ? 4 : 0}px;`;
        this.actor.accessible_name = this.item.displayName;
        this.actor.visible = this.wanted;
    }

    destroy(): void {
        if (this.destroyed)
            return;
        this.destroyed = true;
        if (!this.menuDestroyed) {
            this.menuManager.removeMenu(this.menu);
            this.menu.destroy();
        }
        this.actor.destroy();
    }

    private updateIcon(style: IconStyle): void {
        const override = this.configuration.overrideFor(this.item.key).iconName;
        const scale = St.ThemeContext.get_for_stage(global.stage as Clutter.Stage).scale_factor;
        const appIcon = this.item.resolveIcon(style.iconSize * scale);
        this.catalog.remember(this.item.key, this.item.displayName, appIcon?.preview ?? null);
        const shown = override !== '' ? this.item.resolveThemeIcon(override) : appIcon;
        this.icon.gicon = shown?.gicon ?? null;
        // An app with only a text label (no picture) shows just the label.
        this.icon.visible = shown !== null || this.item.properties.label === '';
        if (!shown)
            this.icon.icon_name = 'image-missing';
    }

    private bindMenu(): void {
        const client = this.item.menu;
        if (client === this.boundMenu)
            return;
        this.boundMenu = client;
        this.menu.removeAll();
        if (!client)
            return;
        client.onChanged(root => {
            if (client === this.boundMenu)
                this.renderMenu(client, root);
        });
        if (client.layout)
            this.renderMenu(client, client.layout);
    }

    private renderMenu(client: DbusMenu, root: MenuNode): void {
        this.renderer.render(this.menu, root, client);
    }

    private onClicked(button: number): void {
        const config = this.configuration.current;
        const [x, y] = this.actor.get_transformed_position();
        const time = global.get_current_time();
        if (button === Clutter.BUTTON_PRIMARY) {
            if (config.leftClickAction === 'menu' || this.item.properties.itemIsMenu)
                void this.openMenu();
            else
                void this.activateOrMenu(x, y, time);
        } else if (button === Clutter.BUTTON_SECONDARY) {
            void this.openMenu();
        } else if (button === Clutter.BUTTON_MIDDLE) {
            this.onMiddleClick(x, y, time);
        }
    }

    private onMiddleClick(x: number, y: number, time: number): void {
        switch (this.configuration.current.middleClickAction) {
        case 'secondary-activate':
            void this.item.secondaryActivate(x, y, time);
            break;
        case 'activate':
            void this.item.activate(x, y, time);
            break;
        case 'menu':
            void this.openMenu();
            break;
        case 'none':
            break;
        }
    }

    private async activateOrMenu(x: number, y: number, time: number): Promise<void> {
        const handled = await this.item.activate(x, y, time);
        if (!handled)
            await this.openMenu();
    }

    private async openMenu(): Promise<void> {
        const client = this.boundMenu;
        if (!client) {
            const [x, y] = this.actor.get_transformed_position();
            this.item.contextMenu(Math.round(x), Math.round(y + this.actor.height));
            return;
        }
        if (this.menu.isOpen) {
            this.menu.close(BoxPointer.PopupAnimation.FULL);
            return;
        }
        // Some apps only fill their menu when told it is about to open.
        if (this.menu.isEmpty())
            await client.aboutToShow(0);
        else
            void client.aboutToShow(0);
        if (!this.menu.isEmpty())
            this.menu.open(BoxPointer.PopupAnimation.FULL);
    }

    private onMenuOpenChanged(open: boolean): void {
        if (open)
            this.actor.add_style_pseudo_class('checked');
        else
            this.actor.remove_style_pseudo_class('checked');
        this.boundMenu?.sendEvent(0, open ? 'opened' : 'closed', global.get_current_time());
    }

    private onScroll(event: Clutter.Event): boolean {
        if (!this.configuration.current.scrollEnabled)
            return Clutter.EVENT_PROPAGATE;
        // Every wheel step also arrives as a smooth event: only those are used.
        if (event.get_scroll_direction() !== Clutter.ScrollDirection.SMOOTH)
            return Clutter.EVENT_STOP;
        const [dx, dy] = event.get_scroll_delta();
        this.scrollRemainder.x += dx;
        this.scrollRemainder.y += dy;
        const steps = { x: Math.trunc(this.scrollRemainder.x), y: Math.trunc(this.scrollRemainder.y) };
        this.scrollRemainder.x -= steps.x;
        this.scrollRemainder.y -= steps.y;
        if (steps.y !== 0)
            this.item.scroll(steps.y, 'vertical');
        if (steps.x !== 0)
            this.item.scroll(steps.x, 'horizontal');
        return Clutter.EVENT_STOP;
    }
}

export { MenuRenderer } from './menu_renderer/index.js';
