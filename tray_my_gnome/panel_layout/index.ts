import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import type St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/** The top bar's three sections; private in the shell, so typed here. */
interface PanelBoxes {
    readonly _leftBox: St.BoxLayout;
    readonly _centerBox: St.BoxLayout;
    readonly _rightBox: St.BoxLayout;
}

type Section = 'left' | 'center' | 'right';

/** On the top bar while Theme My GNOME draws its sections as floating islands (its top_bar ISLANDS_CLASS). */
const ISLANDS_CLASS = 'theme-my-gnome-islands';
/** The gap kept between islands: the one Theme My GNOME holds a floating bar from the screen's edges with. */
const ISLAND_GAP = 8;

/** Where each section goes, from the panel's start edge (left in left-to-right languages). */
interface Placement {
    readonly left: readonly [number, number];
    readonly center: readonly [number, number];
    readonly right: readonly [number, number];
}

/**
 * Moves one section to where PanelLayout wants it, right after the shell
 * placed it (constraints run on the box the parent gives the actor).
 */
const SectionConstraint = GObject.registerClass(
class SectionConstraint extends Clutter.Constraint {
    section: Section = 'left';
    place: (width: number) => Placement = () => ({ left: [0, 0], center: [0, 0], right: [0, 0] });

    override vfunc_update_allocation(actor: Clutter.Actor, box: Clutter.ActorBox): void {
        const panel = actor.get_parent();
        if (!panel)
            return;
        const width = panel.width;
        const [start, end] = this.place(width)[this.section];
        const rtl = panel.get_text_direction() === Clutter.TextDirection.RTL;
        const x1 = rtl ? width - end : start;
        box.set_origin(x1, box.y1);
        box.set_size(Math.max(0, end - start), box.y2 - box.y1);
    }
});

/**
 * PanelLayout — lays out the three sections of the top bar a bit better
 * than the shell does:
 * - an empty space of the chosen width at both ends of the bar, so the
 *   first and last icons are not glued to the screen's edges;
 * - when the right section is wider than its half of the bar (e.g. a
 *   screen sharing indicator just appeared), the clock moves aside
 *   instead of the last icons (the system menu) being pushed off screen.
 */
export class PanelLayout {
    private readonly constraints: Array<[Clutter.Actor, Clutter.Constraint]> = [];
    private padding = 0;
    private styleClassId = 0;

    start(padding: number): void {
        this.padding = padding;
        const boxes = Main.panel as unknown as PanelBoxes;
        const sections: Array<[Section, St.BoxLayout]> = [
            ['left', boxes._leftBox], ['center', boxes._centerBox], ['right', boxes._rightBox],
        ];
        for (const [section, box] of sections) {
            const constraint = new SectionConstraint();
            constraint.section = section;
            constraint.place = width => this.place(width);
            box.add_constraint(constraint);
            this.constraints.push([box, constraint]);
        }
        // Islands come and go with Theme My GNOME's settings: the gap between them with them.
        this.styleClassId = Main.panel.connect('notify::style-class', () => Main.panel.queue_relayout());
        Main.panel.queue_relayout();
    }

    setPadding(padding: number): void {
        if (padding === this.padding)
            return;
        this.padding = padding;
        Main.panel.queue_relayout();
    }

    destroy(): void {
        if (this.styleClassId)
            Main.panel.disconnect(this.styleClassId);
        this.styleClassId = 0;
        for (const [actor, constraint] of this.constraints)
            actor.remove_constraint(constraint);
        this.constraints.length = 0;
        Main.panel.queue_relayout();
    }

    /**
     * The shell's own rules (clock centered on the work area, each side
     * at most half of what is left), then the edge padding, then the
     * right section kept whole: it may take room from the clock's side.
     * Drawn as floating islands, the sections keep a gap between them as
     * they near each other, so a growing right island pushes the clock
     * aside without touching it.
     */
    private place(width: number): Placement {
        const boxes = Main.panel as unknown as PanelBoxes;
        const leftNatural = boxes._leftBox.get_preferred_width(-1)[1];
        const centerNatural = boxes._centerBox.get_preferred_width(-1)[1];
        const rightNatural = boxes._rightBox.get_preferred_width(-1)[1];
        const padding = Math.max(0, Math.min(this.padding, Math.floor(width / 4)));

        const sideWidth = Math.max(0, (width - centerNatural + this.centerOffset()) / 2);
        const rightWidth = Math.min(rightNatural, width - 2 * padding);
        const rightStart = width - padding - rightWidth;

        const gap = Main.panel.has_style_class_name(ISLANDS_CLASS) ? ISLAND_GAP : 0;
        let centerStart = Math.ceil(sideWidth);
        // The clock moves aside only when the right section would cover it.
        centerStart = Math.max(padding, Math.min(centerStart, rightStart - gap - centerNatural));
        const centerEnd = centerStart + centerNatural;

        const leftEnd = Math.max(padding, Math.min(padding + leftNatural, Math.floor(sideWidth), centerStart - gap));
        return {
            left: [padding, leftEnd],
            center: [centerStart, centerEnd],
            right: [rightStart, width - padding],
        };
    }

    /** Same as the shell: the clock is centered on the work area, not on the monitor. */
    private centerOffset(): number {
        const monitor = Main.layoutManager.findMonitorForActor(Main.panel);
        if (!monitor)
            return 0;
        const workArea = Main.layoutManager.getWorkAreaForMonitor(monitor.index);
        return 2 * (workArea.x - monitor.x) + workArea.width - monitor.width;
    }
}
