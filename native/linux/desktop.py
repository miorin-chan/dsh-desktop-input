"""One local WebKit editor and a keyboard launcher independent of the system tray."""

import json
import time

from gi.repository import Gdk, GLib, Gtk, WebKit2

import target
from host import Host, SERVICES, valid_id
from microphone import Microphone
from shortcuts import Shortcuts


DOCUMENT = '''<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';
base-uri 'none'; form-action 'none'"></head><body></body></html>'''


def workarea():
    display = Gdk.Display.get_default()
    pointer = display.get_default_seat().get_pointer()
    if pointer:
        _, x, y = pointer.get_position()
        monitor = display.get_monitor_at_point(x, y)
        if monitor:
            return monitor.get_workarea()
    return display.get_monitor(0).get_workarea()


def keyboard_layer(window):
    # In a supporting compositor this surface never takes keyboard focus, even on click.
    try:
        import gi
        gi.require_version('GtkLayerShell', '0.1')
        from gi.repository import GtkLayerShell as layer
        if not layer.is_supported() or not hasattr(layer, 'set_keyboard_mode'):
            return False
    except (ImportError, AttributeError, ValueError, OSError):
        return False
    layer.init_for_window(window)
    layer.set_namespace(window, 'dsh-desktop-input')
    layer.set_layer(window, layer.Layer.TOP)
    layer.set_keyboard_mode(window, layer.KeyboardMode.NONE)
    for edge in (layer.Edge.RIGHT, layer.Edge.BOTTOM):
        layer.set_anchor(window, edge, True)
        layer.set_margin(window, edge, 24)
    return True


class Desktop:
    def __init__(self, output, session, script):
        self.session = session
        self.host = Host(GLib, output, self.event, self.reply, Gtk.main_quit)
        self.shortcuts = Shortcuts(session, self.trigger, self.report)
        self.microphone = Microphone(self.reply, self.signal, self.report)
        self.ready = False
        self.active = False
        self.opening = None
        self.returning = False
        self.warning = None
        self.generation = 0
        self.destination = None
        self.candidate = None
        self.expiry = None
        self.menu = None
        self.press = None
        self.menu_event = None
        self.requested_height = 50
        self.height = 50
        self.window = Gtk.Window()
        self.window.set_decorated(False)
        self.window.set_keep_above(True)
        self.window.set_skip_taskbar_hint(True)
        self.window.set_default_size(872, self.height)
        self.window.connect('delete-event', self._close_window)
        self.window.connect('focus-in-event', self._focus)
        self.window.connect('focus-out-event', self._blur)
        self.web = self._editor(script)
        self.window.add(self.web)
        theme = Gtk.IconTheme.get_default()
        icon = next((name for name in ('input-keyboard-symbolic', 'input-keyboard') if theme.has_icon(name)), None)
        self.button = Gtk.Button.new_from_icon_name(icon, Gtk.IconSize.LARGE_TOOLBAR) if icon else Gtk.Button(label='⌨')
        self.button.set_focus_on_click(False)
        self.launcher = Gtk.Window()
        self.launcher.set_icon_name('input-keyboard')
        self.launcher.set_accept_focus(False)
        self.launcher.set_focus_on_map(False)
        self.launcher.set_decorated(False)
        self.launcher.set_resizable(False)
        self.launcher.set_keep_above(True)
        self.launcher.add(self.button)
        self.launcher.connect('delete-event', self._close_window)
        layer = session == 'wayland' and keyboard_layer(self.launcher)
        if session == 'wayland' and not layer:
            self.button.connect('enter-notify-event', self._enter)
            self.button.connect('leave-notify-event', self._leave)
            self.button.connect('clicked', self._click)
        else:
            self.button.connect('clicked', lambda *_: self.trigger('menu'))
        if not layer:
            self.launcher.connect('button-press-event', self._move_launcher)
        if session == 'x11':
            area = workarea()
            self.launcher.move(area.x + area.width - 76, area.y + area.height - 72)
        self.web.load_html(DOCUMENT, None)

    def _editor(self, script):
        manager = WebKit2.UserContentManager()
        manager.connect('script-message-received::input', self._message)
        manager.register_script_message_handler('input')
        langs = json.dumps(list(GLib.get_language_names()))
        manager.add_script(WebKit2.UserScript.new(
            f"window.inputBackend='webkitgtk';window.systemLanguages={langs};\n" + script,
            WebKit2.UserContentInjectedFrames.TOP_FRAME, WebKit2.UserScriptInjectionTime.END, None, None))
        web = WebKit2.WebView(web_context=WebKit2.WebContext.new_ephemeral(), user_content_manager=manager)
        web.get_settings().set_javascript_can_open_windows_automatically(False)
        web.get_settings().set_enable_developer_extras(False)
        web.connect('decide-policy', self._policy)
        web.connect('web-process-terminated', lambda *_: Gtk.main_quit())
        web.connect('button-press-event', self._pressed)
        web.connect('button-release-event', self._released)
        screen = self.window.get_screen()
        visual = screen.get_rgba_visual()
        if visual and screen.is_composited():
            self.window.set_visual(visual)
            self.window.set_app_paintable(True)
            web.set_background_color(Gdk.RGBA(0, 0, 0, 0))
        return web

    def _policy(self, web, decision, kind):
        if not self.ready and kind == WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
            if decision.get_navigation_action().get_request().get_uri() == 'about:blank':
                decision.use()
                return True
        if not self.ready and kind == WebKit2.PolicyDecisionType.RESPONSE:
            if decision.get_request().get_uri() == 'about:blank':
                decision.use()
                return True
        decision.ignore()
        return True

    def _title(self, title):
        for window in (self.window, self.launcher):
            window.set_title(title)
        self.button.set_tooltip_text(title)
        self.button.get_accessible().set_name(title)

    def _move_launcher(self, widget, event):
        if event.button == 3:
            widget.begin_move_drag(3, int(event.x_root), int(event.y_root), event.time)
            return True
        return False

    def _enter(self, widget, event):
        # Some Wayland compositors focus the launcher on mouse-down despite
        # accept-focus=false. Remember only a short-lived binding on this button.
        self._leave()
        if not self.active and not self.returning and not self.warning and not self.launcher.is_active():
            deadline = time.monotonic() + 2
            destination, problem = target.capture()
            self.candidate = (deadline, destination, problem)
            self.expiry = GLib.timeout_add(max(1, int((deadline - time.monotonic()) * 1000)), self._expire)
        return False

    def _expire(self):
        self.candidate = self.expiry = None
        return False

    def _leave(self, *args):
        if self.expiry:
            GLib.source_remove(self.expiry)
        return self._expire()

    def _click(self, button):
        candidate = self.candidate
        self._leave()
        if not self.launcher.is_active() or self.active or self.returning or self.warning:
            self.trigger('menu')
            return
        if not candidate or candidate[0] <= time.monotonic():
            self._open('menu', None, 'changed')
            return
        _, destination, problem = candidate
        if not destination:
            self._open('menu', None, problem)
            return
        self.returning = True
        self.launcher.hide()
        GLib.timeout_add(25, self._restore, destination, time.monotonic() + .6)

    def _restore(self, destination, deadline):
        if time.monotonic() < deadline:
            if not destination.focused():
                return True
            if destination.unchanged():
                self.returning = False
                self._open('menu', destination, '')
                return False
        self.returning = False
        self._open('menu', None, 'changed')
        return False

    def _pressed(self, widget, event):
        if event.button == 1:
            self.press = (1, int(event.x_root), int(event.y_root), event.time)
        return False

    def _released(self, widget, event):
        self.press = None
        if event.button == 1:
            self.menu_event = (time.monotonic(), event.copy())
        return False

    def _close_window(self, *args):
        self.hide()
        return True

    def _focus(self, *args):
        if self.opening is not None:
            self.web.grab_focus()
            self.signal('open', self.opening)
            self.opening = None
        return False

    def _blur(self, *args):
        if self.active and not self.returning:
            GLib.idle_add(self._check_focus, self.generation)
        return False

    def _check_focus(self, generation):
        if (self.active and not self.returning and generation == self.generation
                and not self.window.is_active() and self.menu is None and not self.microphone.confirming):
            self.hide()
        return False

    def _shape(self, width, height):
        self.width, self.height = width, height
        if self.session == 'wayland':
            # Tiling compositors can float this editor without splitting the target window.
            bounds = Gdk.Geometry()
            bounds.min_width = bounds.max_width = width
            bounds.min_height = bounds.max_height = height
            self.window.set_geometry_hints(None, bounds, Gdk.WindowHints.MIN_SIZE | Gdk.WindowHints.MAX_SIZE)
        self.window.resize(width, height)

    def _mapped(self):
        # GTK may use WebKit's natural height on the first Wayland configure.
        if self.window.get_visible():
            self.window.resize(self.width, self.height)
        return False

    def _resize(self, height):
        self.requested_height = min(640, max(50, height))
        if not self.window.get_visible():
            return
        area = self.window.get_display().get_monitor_at_window(self.window.get_window()).get_workarea()
        height = min(self.requested_height, max(1, area.height - 32))
        width, _ = self.window.get_size()
        if height != self.height:
            if self.session == 'x11':
                x, y = self.window.get_position()
                self.window.move(x, min(area.y + area.height - height, max(area.y, y + self.height - height)))
            self._shape(min(width, max(1, area.width - 32)), height)

    def _show(self, timestamp):
        area = workarea()
        width = min(872, max(1, area.width - 32))
        self._shape(width, min(self.requested_height, max(1, area.height - 32)))
        if self.session == 'x11':
            self.window.move(area.x + (area.width - width) // 2,
                             area.y + max(0, round(area.height * .78) - self.height))
        self.window.show_all()
        self.window.present_with_time(timestamp)
        if self.session == 'wayland':
            GLib.idle_add(self._mapped)
        self.web.grab_focus()

    def trigger(self, role, timestamp=Gdk.CURRENT_TIME):
        if not self.ready or self.returning:
            return
        if self.active:
            if role == 'menu':
                self.hide()
            elif self.window.is_active() and not self.microphone.confirming and self.menu is None:
                self.signal('shortcut', role)
            else:
                self.window.error_bell()
            return
        if self.warning:
            destination, problem = None, self.warning
            self.warning = None
        else:
            destination, problem = target.capture()
            if role == 'dictation' and not destination:
                self.button.error_bell()
                return
        self._open(role, destination, problem, timestamp)

    def _open(self, role, destination, problem, timestamp=Gdk.CURRENT_TIME):
        self.generation += 1
        self.active = True
        self.destination = destination
        self._binding(problem)
        self.opening = dict(canDictate=problem in ('', 'unsupported', 'manual'),
                            forceDictate=role == 'dictation' and destination is not None)
        self._show(timestamp)

    def _binding(self, problem):
        binding = dict(generation=self.generation if self.destination else 0,
                       name=self.destination.name if self.destination else '',
                       problem=problem, compatible=False)
        if self.destination and self.destination.single_line:
            binding['singleLine'] = True
        self.signal('binding', binding)

    def _copy(self, text):
        if not isinstance(text, str) or '\x00' in text or not self.window.is_active():
            return 'failed'
        try:
            clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
            if clipboard is None:
                return 'failed'
            clipboard.set_text(text, -1)
            return True
        except (GLib.Error, UnicodeError, ValueError, RuntimeError):
            return 'failed'

    def hide(self):
        if not self.active or self.returning:
            return
        self.active = False
        self.opening = self.destination = self.press = self.menu_event = None
        if self.menu:
            self.menu.popdown()
        self.microphone.discard()
        self.host.clear()
        self.signal('hide')
        self.window.hide()
        if not self.launcher.get_visible():
            self.launcher.show_all()

    def _insert(self, serial, params):
        text = params.get('text')
        if (not self.destination or not self.window.is_active() or not isinstance(text, str)
                or not text.strip() or not valid_id(params.get('generation')) or params['generation'] != self.generation):
            self.reply(serial, None)
            return
        # Consume the binding before hiding. Never redirect focus or retry a write.
        destination = self.destination
        self.destination = None
        self.returning = True
        self.window.hide()
        GLib.timeout_add(25, self._deliver, destination, text, serial, time.monotonic() + .6)

    def _deliver(self, destination, text, serial, deadline):
        if time.monotonic() >= deadline:
            result = 'changed'
        elif destination.focused():
            result = destination.insert(text)
        else:
            return True
        self.returning = False
        if result == 'inserted':
            self.reply(serial, result)
            self.hide()
        else:
            self.reply(serial, None)
            if destination.same_window():
                self._binding(result)
                self._show(Gdk.CURRENT_TIME)
                self.signal('focus')
            else:
                self.warning = result
                self.hide()
        return False

    def _menu(self, serial, params):
        self.menu = menu = Gtk.Menu()
        empty = bool(params.get('empty'))
        choice = ''

        def choose(item, command):
            nonlocal choice
            choice = command

        def done(widget):
            self.menu = None
            self.reply(serial, choice if self.active else '')
            if self.active and choice == 'paste':
                self.web.execute_editing_command('Paste')
            if choice == 'close':
                self.hide()
            GLib.idle_add(self._check_focus, self.generation)

        for key in (('paste', 'sample', 'copy', 'ready', 'close') if empty else ('paste', 'copy', 'ready', 'close')):
            if key in ('ready', 'close'):
                menu.append(Gtk.SeparatorMenuItem())
            item = Gtk.MenuItem.new_with_label(params[key])
            item.set_sensitive(key != 'ready' and not (empty and key == 'copy'))
            item.connect('activate', choose, key)
            menu.append(item)
        menu.connect('selection-done', done)
        menu.show_all()
        recent = self.menu_event and time.monotonic() - self.menu_event[0] < 1
        menu.popup_at_widget(self.web, Gdk.Gravity.SOUTH_WEST, Gdk.Gravity.NORTH_WEST,
                             self.menu_event[1] if recent else None)

    def _call(self, method, *args):
        values = ','.join(json.dumps(arg, separators=(',', ':')) for arg in args)
        self.web.evaluate_javascript(f'window.desktopInput.{method}({values})', -1, None, None, None, None, None)

    def signal(self, event, value=False):
        self._call('signal', event, value)

    def reply(self, serial, value=True, error=None):
        self._call('reply', serial, value, error)

    def event(self, event, value):
        if event == 'locale' and (value is None or isinstance(value, str)):
            self.signal(event, value)
        elif event == 'autoDictate' and isinstance(value, bool):
            self.signal(event, value)
        elif event == 'shortcuts' and isinstance(value, dict):
            self.shortcuts.update(value)

    def report(self):
        if self.ready:
            self.host.report(dict(session=self.session, accessibility=target.available(),
                                  shortcuts=self.shortcuts.status, microphone=self.microphone.status))
        return True

    def _message(self, manager, result):
        value = result.get_js_value()
        if not value.is_string():
            return
        try:
            # A local draft can exceed the service pipe's limit. Resolve it here and
            # let the destination reject oversized inserts without losing the draft.
            message = json.loads(value.to_string())
        except (ValueError, RecursionError):
            return
        if not isinstance(message, dict) or not valid_id(message.get('id')):
            return
        serial, method, params = message['id'], message.get('method'), message.get('params')
        if not isinstance(params, dict) or not isinstance(method, str):
            return self.reply(serial, None, 'invalid')
        if method == 'ready' and not self.ready:
            self._title(params['title'])
            self.launcher.show_all()
            self.ready = True
            self.report()
            GLib.timeout_add_seconds(30, self.report)
        elif method == 'size' and type(params.get('height')) is int:
            self._resize(params['height'])
        elif method == 'title':
            self._title(params['title'])
        elif method == 'cancel':
            return self.host.cancel(serial)
        elif method == 'discard':
            self.microphone.discard(params.get('token'))
        elif not self.active or self.returning:
            return self.reply(serial, None, 'cancelled')
        elif method == 'close':
            self.hide()
        elif method == 'beep':
            self.window.error_bell()
        elif method == 'drag':
            if self.press:
                self.window.begin_move_drag(*self.press)
                self.press = None
        elif method == 'copy':
            return self.reply(serial, self._copy(params.get('text')))
        elif method == 'menu' and self.menu is None:
            return self._menu(serial, params)
        elif method == 'insert':
            return self._insert(serial, params)
        elif method == 'start':
            return self.microphone.start(self.window, serial, params)
        elif method == 'stop':
            return self.microphone.stop(serial, params.get('token'))
        elif method in SERVICES:
            return self.host.request(serial, method, params)
        else:
            return self.reply(serial, None, 'invalid')
        self.reply(serial)

    def close(self):
        self._leave()
        self.shortcuts.close()
        self.microphone.discard()
        self.launcher.destroy()
        self.window.destroy()
