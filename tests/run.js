// Dev-level checks, run with: make test
// Runs inside a private D-Bus session (dbus-run-session), so it never touches the real tray.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const root = `${System.programPath.replace(/\/tests\/run\.js$/, '')}/build/tray_my_gnome`;
const { OverridesCodec, cssColor } = await import(`file://${root}/configuration/index.js`);
const { Configuration, SettingsMigration } = await import(`file://${root}/configuration/index.js`);
const { textColorStyle } = await import(`file://${root}/bar_tone/index.js`);
const { InkDetector } = await import(`file://${root}/color_filter/ink_detector/index.js`);
const GdkPixbuf = (await import('gi://GdkPixbuf')).default;
const { SessionBus } = await import(`file://${root}/session_bus/index.js`);
const { StatusNotifierWatcher, ItemDiscovery } = await import(`file://${root}/status_notifier_watcher/index.js`);

let failures = 0;
let passed = 0;
function check(name, condition, detail = '') {
    if (condition) { passed++; return; }
    failures++;
    print(`FAIL ${name} ${detail}`);
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const wait = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { resolve(); return GLib.SOURCE_REMOVE; }));
async function until(condition, timeoutMs = 4000) {
    for (let waited = 0; waited < timeoutMs; waited += 20) {
        if (condition())
            return true;
        await wait(20);
    }
    return condition();
}

// ── OverridesCodec ───────────────────────────────────────────────────────
const codec = new OverridesCodec();
const parsed = codec.parseOverrides(JSON.stringify({
    discord: { hidden: true, iconName: 'x', style: { iconSize: 500, tintColor: '#ABCDEF', tintMode: 'nope', invert: 'yes', hueShift: 90 } },
    bad: 3,
}));
check('override parsed', parsed.has('discord') && !parsed.has('bad'));
check('int clamped', parsed.get('discord').style.iconSize === 64);
check('color normalized', parsed.get('discord').style.tintColor === '#abcdef');
check('invalid choice dropped', !('tintMode' in parsed.get('discord').style));
check('invalid boolean dropped', !('invert' in parsed.get('discord').style));
check('double kept', parsed.get('discord').style.hueShift === 90);
const withBackground = codec.parseOverrides(JSON.stringify({ a: { style: { backgroundColor: '#FF7800', backgroundOpacity: 7 } } })).get('a').style;
check('background parsed', withBackground.backgroundColor === '#ff7800' && withBackground.backgroundOpacity === 1);
check('background css', cssColor('#ff7800', 0.5) === 'rgba(255, 120, 0, 0.5)');
check('garbage json', codec.parseOverrides('{oops').size === 0);
check('empty override not stored', codec.formatOverrides(new Map([['a', { hidden: false, iconName: '', style: {} }]])) === '{}');
check('known items', eq(codec.parseKnownItems('[{"key":"a","title":"A","icon":"x"},{"title":"no key"}]'), [{ key: 'a', kind: 'tray', title: 'A', icon: 'x' }]));

// ── Configuration (defaults + per-icon values) ──────────────────────────
const values = {
    'tray-position': 'right', 'tray-index': 0, 'tray-padding': 4, 'icon-spacing': 2, 'edge-padding': 6, 'show-labels': true,
    'hover-highlight': true, 'highlight-radius': 8, 'left-click-action': 'activate',
    'middle-click-action': 'secondary-activate', 'scroll-enabled': true, 'show-passive-items': false,
    'legacy-tray-enabled': true, 'follow-text-color': false,
    'item-order': [], 'item-overrides': JSON.stringify({ app: { hidden: false, iconName: '', style: { iconSize: 24, tintStrength: 1 } } }),
};
const fakeSettings = {
    get_boolean: key => values[key], get_int: key => values[key], get_double: key => values[key],
    get_string: key => values[key], get_strv: key => values[key], connect: () => 1, disconnect: () => {},
};
const configuration = new Configuration(fakeSettings, codec);
check('default style', configuration.styleFor('other').iconSize === 16 && configuration.styleFor('other').tintStrength === 0);
check('override merged', configuration.styleFor('app').iconSize === 24 && configuration.styleFor('app').tintStrength === 1
    && configuration.styleFor('app').paddingHorizontal === 6);
check('panel icons only get what was set', JSON.stringify(configuration.panelStyleFor('app')) === '{"iconSize":24,"tintStrength":1}'
    && JSON.stringify(configuration.panelStyleFor('other')) === '{}');

// ── Follow the text color ───────────────────────────────────────────────
const look = { background: '#102040', text: '#a0c8ff' };
const colored = { tintColor: '#ff0000', tintStrength: 0.5, saturation: 2, backgroundColor: '#00ff00', backgroundOpacity: 0 };
check('text color off keeps the style', textColorStyle(false, colored, look, false) === colored);
const following = textColorStyle(true, colored, look, false);
check('text color keeps the shapes', following.tintMode === 'shapes' && following.tintStrength === 1
    && following.saturation === 1 && following.tintColor === '#a0c8ff' && following.backgroundOpacity === 0);
const pillText = textColorStyle(true, {}, look, true);
check('pill in the text color: text background, icon in the bar color', pillText.backgroundColor === '#a0c8ff'
    && pillText.backgroundOpacity === 1 && pillText.tintColor === '#102040');
const ownBackground = textColorStyle(true, { backgroundOpacity: 0.4 }, look, false);
check('own background in the text color', ownBackground.backgroundColor === '#a0c8ff'
    && ownBackground.backgroundOpacity === 1 && ownBackground.tintColor === '#102040');
check('text color is off by default and global', configuration.current.followTextColor === false);

// ── Settings of older versions ──────────────────────────────────────────
function migrate(overrides, userValue = null) {
    const saved = { 'item-overrides': JSON.stringify(overrides), 'follow-text-color': userValue };
    new SettingsMigration({
        get_string: key => saved[key], get_user_value: key => saved[key],
        set_string: (key, value) => { saved[key] = value; }, set_boolean: (key, value) => { saved[key] = value; },
    }, codec).run();
    return saved;
}
const perIcon = migrate({ a: { style: { followTextColor: true, iconSize: 20 } }, b: { style: { followTextColor: true } } });
check('per-icon text color became global', perIcon['follow-text-color'] === true);
check('per-icon text color removed, the rest kept', eq(JSON.parse(perIcon['item-overrides']),
    { a: { hidden: false, iconName: '', style: { iconSize: 20 } } }));
check('black and white became global', migrate({ a: { style: { monochrome: true } } })['follow-text-color'] === true);
check('nothing to migrate', migrate({ a: { style: { followTextColor: false } } })['follow-text-color'] === null);
check('the global choice wins', migrate({ a: { style: { followTextColor: true } } }, false)['follow-text-color'] === false);

// ── Fake tray app on its own connection (another "process") ──────────────
const ITEM_XML = `<node><interface name="org.kde.StatusNotifierItem">
  <property name="Id" type="s" access="read"/><property name="Title" type="s" access="read"/>
  <property name="Status" type="s" access="read"/><property name="IconName" type="s" access="read"/>
  <property name="IconPixmap" type="a(iiay)" access="read"/><property name="Menu" type="o" access="read"/>
  <property name="ItemIsMenu" type="b" access="read"/>
  <method name="Activate"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
  <signal name="NewTitle"/>
</interface></node>`;
const MENU_XML = `<node><interface name="com.canonical.dbusmenu">
  <method name="GetLayout"><arg type="i" direction="in"/><arg type="i" direction="in"/><arg type="as" direction="in"/>
    <arg type="u" direction="out"/><arg type="(ia{sv}av)" direction="out"/></method>
  <method name="Event"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="in"/><arg type="u" direction="in"/></method>
  <method name="AboutToShow"><arg type="i" direction="in"/><arg type="b" direction="out"/></method>
  <signal name="LayoutUpdated"><arg type="u"/><arg type="i"/></signal>
</interface></node>`;

function newConnection() {
    const address = Gio.dbus_address_get_for_bus_sync(Gio.BusType.SESSION, null);
    return Gio.DBusConnection.new_for_address_sync(address,
        Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION, null, null);
}

function fakeApp(id, title) {
    const connection = newConnection();
    const events = [];
    const state = { title };
    const node = (nodeId, props, children = []) =>
        new GLib.Variant('(ia{sv}av)', [nodeId, props, children.map(child => new GLib.Variant('(ia{sv}av)', child.deepUnpack()))]);
    const item = Gio.DBusExportedObject.wrapJSObject(ITEM_XML, {
        get Id() { return id; },
        get Title() { return state.title; },
        Status: 'Active',
        IconName: '',
        IconPixmap: new GLib.Variant('a(iiay)', [[2, 2, new Uint8Array([255, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255])]]),
        Menu: new GLib.Variant('o', '/MenuBar'),
        ItemIsMenu: false,
        Activate() { events.push('activate'); },
    });
    item.export(connection, '/StatusNotifierItem');
    const menu = Gio.DBusExportedObject.wrapJSObject(MENU_XML, {
        GetLayoutAsync(_params, invocation) {
            const s = v => new GLib.Variant('s', v);
            const layout = node(0, { 'children-display': s('submenu') }, [
                node(1, { label: s('_Open') }),
                node(2, { type: s('separator') }),
                node(3, { label: s('More'), 'children-display': s('submenu') }, [
                    node(4, { label: s('Sub item'), 'toggle-type': s('checkmark'), 'toggle-state': new GLib.Variant('i', 1) }),
                ]),
            ]);
            invocation.return_value(new GLib.Variant('(u(ia{sv}av))', [1, layout.deepUnpack()]));
        },
        Event(itemId, eventId) { events.push(`${eventId}:${itemId}`); },
        AboutToShow() { return false; },
    });
    menu.export(connection, '/MenuBar');
    return { connection, events, state, item, menu };
}

// An app that exists before the tray and never registers: found by discovery.
const early = fakeApp('early-app', 'Early');

const bus = new SessionBus(Gio.DBus.session);
const logger = { info() {}, warn: message => print(`warn: ${message}`), error: (message, error) => print(`error: ${message}: ${error}`) };
const watcher = new StatusNotifierWatcher(bus, new ItemDiscovery(bus), logger);
const added = [];
const removed = [];
watcher.onItemAdded(item => added.push(item));
watcher.onItemRemoved(item => removed.push(item));
watcher.start();
await wait(300);
check('watcher owns the name', (await bus.nameOwner('org.kde.StatusNotifierWatcher', null)) === bus.uniqueName);

// A registering app (Ayatana style: sends its object path).
const app = fakeApp('fake-app', 'Fake');
await new Promise((resolve, reject) => app.connection.call('org.kde.StatusNotifierWatcher', '/StatusNotifierWatcher',
    'org.kde.StatusNotifierWatcher', 'RegisterStatusNotifierItem', new GLib.Variant('(s)', ['/StatusNotifierItem']),
    null, Gio.DBusCallFlags.NONE, -1, null, (c, r) => { try { c.call_finish(r); resolve(); } catch (e) { reject(e); } }));

check('registered item added', await until(() => added.some(item => item.key === 'fake-app')));
const item = added.find(entry => entry.key === 'fake-app');
check('properties read', item?.properties.title === 'Fake' && item.properties.icon.pixmaps.length === 1, JSON.stringify(item?.properties.title));
check('unique id uses the unique bus name', item?.uniqueId === `${app.connection.get_unique_name()}/StatusNotifierItem`);
check('menu layout loaded', await until(() => item?.menu?.layout?.children.length === 3));
const layout = item?.menu?.layout;
check('menu nodes', layout?.children[0].label === '_Open' && layout.children[1].type === 'separator'
    && layout.children[2].isSubmenu && layout.children[2].children[0].toggleType === 'checkmark'
    && layout.children[2].children[0].toggleState === 1, JSON.stringify(layout));

let changes = 0;
item.onChanged(() => changes++);
app.state.title = 'Renamed';
app.item.emit_signal('NewTitle', null);
check('change signal re-reads properties', await until(() => item.properties.title === 'Renamed' && changes > 0));

item.menu.sendEvent(1, 'clicked', 0);
check('menu click reaches the app', await until(() => app.events.includes('clicked:1')));

// Registering twice does not duplicate.
await new Promise(resolve => app.connection.call('org.kde.StatusNotifierWatcher', '/StatusNotifierWatcher',
    'org.kde.StatusNotifierWatcher', 'RegisterStatusNotifierItem', new GLib.Variant('(s)', ['/StatusNotifierItem']),
    null, Gio.DBusCallFlags.NONE, -1, null, () => resolve()));
await wait(200);
check('no duplicate registration', added.filter(entry => entry.key === 'fake-app').length === 1);

check('discovery finds apps that never registered', await until(() => added.some(entry => entry.key === 'early-app'), 5000));

// The app quits: its icon goes away.
app.connection.close_sync(null);
check('icon removed when its app quits', await until(() => removed.some(entry => entry.key === 'fake-app')));

watcher.destroy();
early.connection.close_sync(null);

// Icons drawn with a dark rim: a solid tint must leave the rim out.
function icon(paint) {
    const size = 32;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const [r, g, b, a] = paint(Math.hypot(x - 15.5, y - 15.5));
            data.set([r, g, b, a], (y * size + x) * 4);
        }
    }
    return GdkPixbuf.Pixbuf.new_from_bytes(new GLib.Bytes(data), GdkPixbuf.Colorspace.RGB, true, 8, size, size, size * 4);
}
const ink = new InkDetector();
check('white drawing in a black rim is outlined',
    ink.outlined(icon(d => d < 10 ? [255, 255, 255, 255] : d < 13 ? [0, 0, 0, 160] : [0, 0, 0, 0])));
check('plain white drawing is not outlined', !ink.outlined(icon(d => d < 12 ? [255, 255, 255, 255] : [0, 0, 0, 0])));
check('plain black drawing is not outlined', !ink.outlined(icon(d => d < 12 ? [0, 0, 0, 255] : [0, 0, 0, 0])));
check('dark center in a light ring is not outlined',
    !ink.outlined(icon(d => d < 8 ? [0, 0, 0, 255] : d < 13 ? [200, 60, 40, 255] : [0, 0, 0, 0])));
const twoTone = ink.shadeRange(icon(d => d < 6 ? [255, 255, 255, 255] : d < 13 ? [23, 93, 220, 255] : [0, 0, 0, 0]));
check('two-tone icon has a brightness range', twoTone.shadeHigh > 0.9 && twoTone.shadeLow < 0.4, JSON.stringify(twoTone));
const oneTone = ink.shadeRange(icon(d => d < 12 ? [200, 200, 200, 255] : [0, 0, 0, 0]));
check('single-tone icon has a flat range', oneTone.shadeHigh - oneTone.shadeLow < 0.05, JSON.stringify(oneTone));
check('no icon, no outline', !ink.hasDarkOutline(null));

print(`${passed} passed, ${failures} failed`);
System.exit(failures === 0 ? 0 : 1);
