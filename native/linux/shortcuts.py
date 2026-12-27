"""Passive grabs for configured X11 chords on a dedicated, non-GDK connection."""

import ctypes as c


MODIFIERS = {'Control': 4, 'Option': 8, 'Shift': 1, 'Command': 64}
LOCKS = (0, 2, 16, 18)  # Caps Lock, Num Lock and both
KEYS = {
    'Space': 'space', 'Return': 'Return', 'Tab': 'Tab', 'Backspace': 'BackSpace', 'Delete': 'Delete',
    'Up': 'Up', 'Down': 'Down', 'Left': 'Left', 'Right': 'Right', 'Home': 'Home', 'End': 'End',
    'PageUp': 'Page_Up', 'PageDown': 'Page_Down', 'Minus': 'minus', 'Equal': 'equal',
    'BracketLeft': 'bracketleft', 'BracketRight': 'bracketright', 'Backslash': 'backslash',
    'Semicolon': 'semicolon', 'Quote': 'apostrophe', 'Backquote': 'grave', 'Comma': 'comma',
    'Period': 'period', 'Slash': 'slash',
}
FUNCTIONS = {f'F{i}' for i in range(1, 21)}


def chord(spec):
    if not isinstance(spec, str):
        return None
    *prefix, key = spec.split('+')
    if prefix != [mod for mod in MODIFIERS if mod in prefix]:
        return None
    mask = sum(MODIFIERS[mod] for mod in prefix)
    if key in FUNCTIONS:
        return mask, key
    if mask & ~1:
        if len(key) == 1 and key in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789':
            return mask, key.lower()
        if key in KEYS:
            return mask, KEYS[key]
    return None


class Cookie(c.Structure):
    _fields_ = [('sequence', c.c_uint)]


class KeyEvent(c.Structure):
    _fields_ = [('type', c.c_uint8), ('key', c.c_uint8), ('sequence', c.c_uint16),
                ('time', c.c_uint32), ('windows', c.c_uint32 * 3), ('coords', c.c_int16 * 4),
                ('state', c.c_uint16)]


class XConnection:
    def __init__(self, name, root):
        # Checked requests avoid changing GDK's process-wide X error handler on conflicts.
        self.root = root
        self.lib = lib = c.CDLL('libxcb.so.1')
        ptr, byte, word, window = c.c_void_p, c.c_uint8, c.c_uint16, c.c_uint32
        lib.xcb_connect.argtypes = [c.c_char_p, ptr]
        lib.xcb_connect.restype = ptr
        lib.xcb_connection_has_error.argtypes = [ptr]
        lib.xcb_get_file_descriptor.argtypes = [ptr]
        lib.xcb_disconnect.argtypes = [ptr]
        lib.xcb_disconnect.restype = None
        lib.xcb_grab_key_checked.argtypes = [ptr, byte, window, word, byte, byte, byte]
        lib.xcb_grab_key_checked.restype = Cookie
        lib.xcb_ungrab_key.argtypes = [ptr, byte, window, word]
        lib.xcb_ungrab_key.restype = Cookie
        lib.xcb_request_check.argtypes = [ptr, Cookie]
        lib.xcb_request_check.restype = ptr
        lib.xcb_flush.argtypes = [ptr]
        lib.xcb_poll_for_event.argtypes = [ptr]
        lib.xcb_poll_for_event.restype = c.POINTER(KeyEvent)
        self.free = c.CDLL(None).free
        self.free.argtypes = [ptr]
        self.free.restype = None
        self.handle = lib.xcb_connect(name.encode(), None)
        if not self.handle or lib.xcb_connection_has_error(self.handle):
            self.close()
            raise OSError()
        self.fd = lib.xcb_get_file_descriptor(self.handle)

    def close(self):
        if self.handle:
            self.lib.xcb_disconnect(self.handle)
            self.handle = None

    def ungrab(self, key, mask):
        self.lib.xcb_ungrab_key(self.handle, key, self.root, mask)

    def grab(self, key, mask):
        for lock in LOCKS:
            cookie = self.lib.xcb_grab_key_checked(self.handle, 0, self.root, mask | lock, key, 1, 1)
            error = self.lib.xcb_request_check(self.handle, cookie)
            if error:
                self.free(error)
                for acquired in LOCKS[:LOCKS.index(lock)]:
                    self.ungrab(key, mask | acquired)
                self.lib.xcb_flush(self.handle)
                return False
        return not self.lib.xcb_connection_has_error(self.handle)

    def reset(self):
        self.ungrab(0, 32768)  # AnyKey and AnyModifier on this private connection only.
        self.lib.xcb_flush(self.handle)

    def poll(self):
        while self.handle:
            event = self.lib.xcb_poll_for_event(self.handle)
            if not event:
                break
            data = event.contents
            values = data.type, data.key, data.state, data.time
            self.free(event)
            yield values


class Shortcuts:
    def __init__(self, session, trigger, changed):
        self.trigger = trigger
        self.changed = changed
        self.status = 'unsupported'
        self.connection = None
        self.pressed = {}
        self.releases = {}
        self.bindings = {}
        self.specs = {}
        if session != 'x11':
            return
        try:
            import gi
            gi.require_version('GdkX11', '3.0')
            from gi.repository import Gdk, GdkX11, GLib
            self.gdk, self.glib = Gdk, GLib
            display = Gdk.Display.get_default()
            root = GdkX11.X11Window.get_xid(display.get_default_screen().get_root_window())
            self.connection = XConnection(display.get_name(), root)
        except (ImportError, ValueError, AttributeError, OSError):
            return
        self.watch = GLib.io_add_watch(self.connection.fd, GLib.PRIORITY_DEFAULT,
                                       GLib.IO_IN | GLib.IO_ERR | GLib.IO_HUP, self._events)
        self.keymap = Gdk.Keymap.get_for_display(display)
        self.handler = self.keymap.connect('keys-changed', lambda *_: self.update(self.specs))
        self.status = 'off'

    def _clear(self):
        for _, timer in self.releases.values():
            self.glib.source_remove(timer)
        self.releases.clear()
        self.pressed.clear()
        self.bindings.clear()

    def close(self):
        if self.connection:
            self._clear()
            self.keymap.disconnect(self.handler)
            self.glib.source_remove(self.watch)
            self.connection.close()
            self.connection = None
            self.status = 'unsupported'

    def update(self, specs):
        if not self.connection:
            return
        self._clear()
        self.connection.reset()
        self.specs = specs
        count = 0
        for role in ('toggle', 'dictation'):
            names = specs.get(role, [])
            if not isinstance(names, list):
                continue
            for spec in names[:16]:
                parsed = chord(spec)
                if not parsed:
                    continue
                mask, symbol = parsed
                count += 1
                found, entries = self.keymap.get_entries_for_keyval(self.gdk.keyval_from_name(symbol))
                key = next((entry.keycode for entry in entries if entry.level == 0), None) if found else None
                if key and (key, mask) not in self.bindings and self.connection.grab(key, mask):
                    self.bindings[key, mask] = role
        self.status = 'off' if not count else 'available' if len(self.bindings) == count else 'limited'
        self.changed()

    def _events(self, fd, condition):
        if condition & (self.glib.IO_ERR | self.glib.IO_HUP):
            self.close()
            self.changed()
            return False
        for kind, key, state, timestamp in self.connection.poll():
            # X11 auto-repeat emits a release followed by a press with the same timestamp.
            if kind == 2:
                if key in self.releases:
                    previous, timer = self.releases.pop(key)
                    self.glib.source_remove(timer)
                    if previous == timestamp:
                        continue
                role = self.bindings.get((key, state & ~18))
                if role:
                    self.pressed[key] = role
            elif kind == 3 and key in self.pressed and key not in self.releases:
                timer = self.glib.timeout_add(25, self._release, key)
                self.releases[key] = timestamp, timer
        return True

    def _release(self, key):
        timestamp, _ = self.releases.pop(key)
        self.trigger(self.pressed.pop(key), timestamp)
        return False
