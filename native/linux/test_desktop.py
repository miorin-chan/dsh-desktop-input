"""Window-to-destination wiring, independent of a live display server."""

import json
import sys
import time
import unittest
from unittest.mock import Mock, patch

with patch.dict(sys.modules, {'gi.repository': Mock()}):
    import desktop


class DesktopTest(unittest.TestCase):
    def setUp(self):
        self.panel = desktop.Desktop.__new__(desktop.Desktop)
        self.panel.generation = 9
        self.panel.active = True
        self.panel.returning = False
        self.panel.menu = None
        self.panel.window = Mock()
        self.panel.launcher = Mock()
        self.panel.reply = Mock()
        self.panel.signal = Mock()
        self.panel._show = Mock()
        self.panel.host = Mock()
        self.panel.microphone = Mock()
        self.destination = self.panel.destination = Mock()
        desktop.GLib.timeout_add.reset_mock()

    def hover(self):
        self.panel.session = 'wayland'
        self.panel.active = False
        self.panel.warning = self.panel.expiry = self.panel.candidate = None
        self.panel._open = Mock()
        self.panel.launcher.is_active.return_value = False
        with patch.object(desktop.target, 'capture', return_value=(self.destination, '')):
            self.panel._enter(None, None)
        self.panel.launcher.is_active.return_value = True

    def test_mouse_launcher_waits_for_the_same_unchanged_destination(self):
        self.hover()
        self.panel._click(None)
        self.panel.launcher.hide.assert_called_once()
        _, restore, *args = desktop.GLib.timeout_add.call_args.args
        self.destination.focused.side_effect = [False, True]
        self.assertTrue(restore(*args))
        self.destination.unchanged.assert_not_called()
        self.assertFalse(restore(*args))
        self.destination.unchanged.assert_called_once()
        self.panel._open.assert_called_once_with('menu', self.destination, '')
        self.destination.insert.assert_not_called()

    def test_launcher_never_retargets_after_leave_timeout_or_focus_change(self):
        for reason in ('leave', 'expired', 'changed'):
            with self.subTest(reason):
                self.hover()
                if reason == 'leave':
                    self.panel._leave()
                if reason == 'expired':
                    self.panel._expire()
                with patch.object(desktop.target, 'capture') as capture:
                    self.panel._click(None)
                    if reason == 'changed':
                        self.destination.unchanged.return_value = False
                        _, restore, *args = desktop.GLib.timeout_add.call_args.args
                        self.assertFalse(restore(*args))
                    capture.assert_not_called()
                self.panel._open.assert_called_once_with('menu', None, 'changed')

    def test_only_explicit_single_line_targets_ask_for_the_panel_limit(self):
        for single_line in (True, False):
            self.destination.single_line = single_line
            self.panel._binding('')
            value = self.panel.signal.call_args.args[1]
            self.assertEqual('singleLine' in value, single_line)

    def test_window_respects_the_current_monitor_workarea(self):
        self.panel.session = 'x11'
        self.panel.web = Mock()
        self.panel.requested_height = 640
        area = Mock(width=320, height=240, x=-320, y=480)
        with patch.object(desktop, 'workarea', return_value=area):
            desktop.Desktop._show(self.panel, 0)
        self.panel.window.resize.assert_called_once_with(288, 208)
        self.panel.window.move.assert_called_once_with(-304, 480)

    def test_copy_requires_an_active_window_and_an_available_clipboard(self):
        clipboard = Mock()
        desktop.Gtk.Clipboard.get.side_effect = [clipboard, None]
        self.panel.window.is_active.side_effect = [False, True, True]
        self.assertEqual(self.panel._copy('unfocused'), 'failed')
        self.assertTrue(self.panel._copy('draft'))
        self.assertEqual(self.panel._copy('no clipboard'), 'failed')
        clipboard.set_text.assert_called_once_with('draft', -1)

    def request(self, generation=9, text='accepted'):
        result = Mock()
        result.get_js_value.return_value.to_string.return_value = json.dumps(
            dict(id=8, method='insert', params=dict(generation=generation, text=text)))
        self.panel._message(None, result)

    def test_late_confirmation_cannot_consume_new_binding(self):
        self.request(generation=8)
        self.assertIs(self.panel.destination, self.destination)
        desktop.GLib.timeout_add.assert_not_called()
        self.request()
        self.assertIsNone(self.panel.destination)
        self.assertTrue(self.panel.returning)
        self.panel.window.hide.assert_called_once()
        _, deliver, *args = desktop.GLib.timeout_add.call_args.args
        self.destination.focused.side_effect = [False, True]
        self.destination.insert.return_value = 'inserted'
        self.assertTrue(deliver(*args))
        self.destination.insert.assert_not_called()
        self.assertFalse(deliver(*args))
        self.destination.insert.assert_called_once_with('accepted')
        self.panel.reply.assert_called_with(8, 'inserted')
        self.assertFalse(self.panel.active)
        self.panel.host.request.assert_not_called()

    def test_timeout_never_steals_focus_or_writes(self):
        self.request()
        self.destination.same_window.return_value = False
        self.assertFalse(self.panel._deliver(self.destination, 'rejected', 8, time.monotonic() - 1))
        self.destination.insert.assert_not_called()
        self.panel._show.assert_not_called()
        self.assertEqual(self.panel.warning, 'changed')
        self.panel.reply.assert_called_once_with(8, None)

    def test_oversize_draft_resolves_with_manual_copy(self):
        self.request(text='x' * (6 * 1024 * 1024))
        _, deliver, *args = desktop.GLib.timeout_add.call_args.args
        self.destination.insert.return_value = 'manual'
        self.assertFalse(deliver(*args))
        self.panel.reply.assert_called_once_with(8, None)
        self.panel.signal.assert_any_call('binding', dict(generation=0, name='', problem='manual', compatible=False))
        self.assertTrue(self.panel.active)
