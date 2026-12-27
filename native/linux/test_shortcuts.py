import unittest
from unittest.mock import Mock, call

from shortcuts import Shortcuts, XConnection, chord


class ShortcutTest(unittest.TestCase):
    def test_x11_keys_and_rejected_typing_keys(self):
        self.assertEqual(chord('Control+Option+Shift+Command+Space'), (77, 'space'))
        self.assertEqual(chord('Control+A'), (4, 'a'))
        self.assertEqual(chord('F20'), (0, 'F20'))
        for spec in ('A', 'Shift+Space', 'Control+Control+A', 'Dictation', 'F21', 'Alt+Space', None):
            self.assertIsNone(chord(spec))

    def test_wayland_does_not_grab_xwayland_keys(self):
        keys = Shortcuts('wayland', Mock(), Mock())
        keys.update(dict(toggle=['Control+Option+Space']))
        self.assertEqual(keys.status, 'unsupported')
        self.assertIsNone(keys.connection)

    def test_lock_variant_conflict_releases_earlier_variants(self):
        connection = XConnection.__new__(XConnection)
        connection.lib, connection.free = Mock(), Mock()
        connection.handle, connection.root = 1, 5
        connection.lib.xcb_request_check.side_effect = [None, None, 3]
        self.assertFalse(connection.grab(65, 12))
        self.assertEqual(connection.lib.xcb_ungrab_key.call_args_list, [call(1, 65, 5, 12), call(1, 65, 5, 14)])
        connection.lib.xcb_flush.assert_called_once_with(1)
        connection.free.assert_called_once_with(3)

    def test_hold_repeat_and_unbind_cancel_pending_activation(self):
        trigger = Mock()
        keys = Shortcuts('wayland', trigger, Mock())
        keys.glib, keys.connection = Mock(), Mock()
        keys.glib.IO_ERR, keys.glib.IO_HUP = 1, 2
        keys.bindings[65, 12] = 'toggle'
        keys.connection.poll.return_value = [(2, 65, 30, 100), (3, 65, 30, 200), (2, 65, 30, 200)]
        keys._events(9, 0)
        self.assertFalse(keys.releases)
        trigger.assert_not_called()
        keys.connection.poll.return_value = [(3, 65, 0, 210)]
        keys._events(9, 0)
        keys._release(65)
        trigger.assert_called_once_with('toggle', 210)
        keys.connection.poll.return_value = [(2, 65, 12, 350), (3, 65, 12, 380)]
        keys._events(9, 0)
        keys._clear()
        self.assertEqual(keys.glib.source_remove.call_count, 2)
        self.assertFalse(keys.releases)
