import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import type { DbusMenu, MenuNode } from '../../../status_notifier_watcher/index.js';

type MenuContainer = PopupMenu.PopupMenuBase;

/**
 * MenuRenderer — draws an app's D-Bus menu as a GNOME Shell popup menu and
 * reports clicks back to the app. Submenus nested inside submenus are laid
 * out inline under a heading, since the shell only unfolds one level.
 */
export class MenuRenderer {
    render(menu: PopupMenu.PopupMenu, root: MenuNode, client: DbusMenu): void {
        menu.removeAll();
        this.addChildren(menu, root, client, 0);
    }

    private addChildren(container: MenuContainer, parent: MenuNode, client: DbusMenu, depth: number): void {
        let lastWasSeparator = true;
        for (const node of parent.children) {
            if (!node.visible)
                continue;
            if (node.type === 'separator') {
                if (!lastWasSeparator)
                    container.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                lastWasSeparator = true;
                continue;
            }
            lastWasSeparator = false;
            if (node.isSubmenu && depth === 0)
                container.addMenuItem(this.submenu(node, client, depth));
            else if (node.isSubmenu)
                this.inlineSubmenu(container, node, client, depth);
            else
                container.addMenuItem(this.item(node, client));
        }
    }

    private item(node: MenuNode, client: DbusMenu): PopupMenu.PopupBaseMenuItem {
        const label = this.label(node.label);
        const icon = this.icon(node);
        const item = icon ? new PopupMenu.PopupImageMenuItem(label, icon) : new PopupMenu.PopupMenuItem(label);
        item.setSensitive(node.enabled);
        item.setOrnament(this.ornament(node));
        item.connect('activate', () => client.sendEvent(node.id, 'clicked', global.get_current_time()));
        return item;
    }

    private submenu(node: MenuNode, client: DbusMenu, depth: number): PopupMenu.PopupSubMenuMenuItem {
        const icon = this.icon(node);
        const item = new PopupMenu.PopupSubMenuMenuItem(this.label(node.label), icon !== null);
        if (icon && item.icon)
            item.icon.gicon = icon;
        item.setSensitive(node.enabled);
        this.addChildren(item.menu, node, client, depth + 1);
        item.menu.connect('open-state-changed', (_menu: PopupMenu.PopupSubMenu, open: boolean) => {
            if (open)
                void client.aboutToShow(node.id);
            client.sendEvent(node.id, open ? 'opened' : 'closed', global.get_current_time());
        });
        return item;
    }

    private inlineSubmenu(container: MenuContainer, node: MenuNode, client: DbusMenu, depth: number): void {
        container.addMenuItem(new PopupMenu.PopupSeparatorMenuItem(this.label(node.label)));
        this.addChildren(container, node, client, depth + 1);
        container.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    }

    private ornament(node: MenuNode): PopupMenu.Ornament {
        const on = node.toggleState === 1;
        if (node.toggleType === 'checkmark')
            return on ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE;
        if (node.toggleType === 'radio')
            return on ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NO_DOT;
        return PopupMenu.Ornament.NONE;
    }

    private icon(node: MenuNode): Gio.Icon | null {
        if (node.iconData)
            return Gio.BytesIcon.new(new GLib.Bytes(node.iconData));
        if (node.iconName !== '')
            return Gio.ThemedIcon.new(node.iconName);
        return null;
    }

    /** Menus mark keyboard mnemonics with "_" ("__" is a literal underscore). */
    private label(text: string): string {
        return text.replace(/__|_/g, match => (match === '__' ? '_' : ''));
    }
}
