import type St from 'gi://St';

import { cssColor, type IconStyle, type TrayConfiguration } from '../../configuration/index.js';

const STYLE_CLASS = 'tray-my-gnome-icon';
const HIGHLIGHT_CLASS = 'tray-my-gnome-highlight';

/**
 * FrameStyler — the clickable frame around every icon in the tray: its
 * padding, the corner radius, its background and whether it lights up on hover.
 */
export class FrameStyler {
    prepare(frame: St.Widget): void {
        frame.add_style_class_name(STYLE_CLASS);
    }

    apply(frame: St.Widget, config: TrayConfiguration, style: IconStyle): void {
        const background = style.backgroundOpacity > 0
            ? ` background-color: ${cssColor(style.backgroundColor, style.backgroundOpacity)};`
            : '';
        frame.set_style(
            `padding: ${style.paddingVertical}px ${style.paddingHorizontal}px; border-radius: ${config.highlightRadius}px;${background}`);
        if (config.hoverHighlight)
            frame.add_style_class_name(HIGHLIGHT_CLASS);
        else
            frame.remove_style_class_name(HIGHLIGHT_CLASS);
    }
}
