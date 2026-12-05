import type St from 'gi://St';

import { cssColor, type IconStyle, type TrayConfiguration } from '../../configuration/index.js';

const STYLE_CLASS = 'tray-my-gnome-icon';
const HIGHLIGHT_CLASS = 'tray-my-gnome-highlight';
/** The icon has a background color of the user's: the highlight is then shaded over it. */
const OWN_BACKGROUND_CLASS = 'tray-my-gnome-own-background';

/**
 * FrameStyler — the clickable frame around every icon in the tray: its
 * padding, the corner radius, its background and whether it lights up on hover.
 */
export class FrameStyler {
    prepare(frame: St.Widget): void {
        frame.add_style_class_name(STYLE_CLASS);
    }

    apply(frame: St.Widget, config: TrayConfiguration, style: IconStyle): void {
        const own = style.backgroundOpacity > 0;
        const background = own ? ` background-color: ${cssColor(style.backgroundColor, style.backgroundOpacity)};` : '';
        if (own)
            frame.add_style_class_name(OWN_BACKGROUND_CLASS);
        else
            frame.remove_style_class_name(OWN_BACKGROUND_CLASS);
        frame.set_style(
            `padding: ${style.paddingVertical}px ${style.paddingHorizontal}px; border-radius: ${config.highlightRadius}px;${background}`);
        if (config.hoverHighlight)
            frame.add_style_class_name(HIGHLIGHT_CLASS);
        else
            frame.remove_style_class_name(HIGHLIGHT_CLASS);
    }
}
