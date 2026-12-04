import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

/** IconPreview — shows a known icon (a theme name or a saved image) in the preferences. */
export class IconPreview {
    image(icon: string, size: number): Gtk.Image {
        const image = new Gtk.Image({ pixel_size: size });
        this.show(image, icon);
        return image;
    }

    /** Puts `icon` into an existing image (a row updated in place keeps its widgets). */
    show(image: Gtk.Image, icon: string): void {
        if (icon.startsWith('/') && GLib.file_test(icon, GLib.FileTest.EXISTS))
            image.set_from_file(icon);
        else
            image.set_from_icon_name(icon !== '' && !icon.startsWith('/') ? icon : 'image-missing');
    }
}
