"""AT-SPI selection and failure invariants without a graphical session."""

import os
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, call, patch

import target
from probe import SAMPLE, SEED


def node(parent, role, *states):
    item = Mock()
    item.get_parent.return_value = parent
    item.get_process_id.return_value = os.getpid() + 1
    item.get_role.return_value = role
    item.get_attributes.return_value = {}
    item.states = set(states)
    item.get_state_set.return_value.contains.side_effect = item.states.__contains__
    item.children = []
    item.get_child_count.side_effect = lambda: len(item.children)
    item.get_child_at_index.side_effect = item.children.__getitem__
    if parent is not None:
        parent.children.append(item)
    return item


class DestinationTest(unittest.TestCase):
    def setUp(self):
        bus = patch.object(target, '_connect')
        self.connection = bus.start()
        self.addCleanup(bus.stop)
        program = patch('target.os.readlink', return_value='/usr/bin/editor')
        self.program = program.start()
        self.addCleanup(program.stop)
        self.receiver()

    def receiver(self):
        self.api = Mock()
        self.s = self.api.StateType
        self.r = self.api.Role
        self.desktop = node(None, self.r.DESKTOP_FRAME)
        self.app = node(self.desktop, self.r.APPLICATION)
        self.app.get_name.return_value = 'Receiver'
        self.window = node(self.app, self.r.FRAME, self.s.ACTIVE)
        self.window.get_name.return_value = 'Document'
        self.box = node(self.window, self.r.PANEL)
        self.field = node(self.box, self.r.TEXT, self.s.EDITABLE, self.s.ENABLED, self.s.SHOWING, self.s.FOCUSED)
        self.text = self.field.get_text_iface.return_value
        self.edit = self.field.get_editable_text_iface.return_value
        self.content = SEED
        self.text.get_character_count.side_effect = lambda: len(self.content)
        self.text.get_caret_offset.return_value = 4
        self.text.get_n_selections.return_value = 1
        self.api.Text.get_selection.return_value = SimpleNamespace(start_offset=2, end_offset=4)
        self.api.Text.get_text.side_effect = lambda field, start, end: self.content[start:end]
        self.edit.insert_text.side_effect = self.insert
        self.edit.delete_text.side_effect = self.delete
        self.connection.return_value = self.api, self.desktop

    def move(self, caret):
        self.text.get_n_selections.return_value = 0
        self.text.get_caret_offset.return_value = caret

    def insert(self, offset, text, size):
        self.content = self.content[:offset] + text + self.content[offset:]
        self.move(offset + len(text))
        return True

    def delete(self, start, end):
        self.content = self.content[:start] + self.content[end:]
        self.move(self.text.get_caret_offset.return_value - (end - start))
        return True

    def capture(self):
        destination, error = target.capture()
        self.assertEqual(error, '')
        self.api.Text.get_text.assert_not_called()
        return destination

    def test_replacement_reads_only_the_inserted_span(self):
        destination = self.capture()
        self.assertEqual(destination.name, 'Receiver')
        self.assertEqual(destination.insert(SAMPLE), 'inserted')
        self.assertEqual(destination.insert(SAMPLE), 'changed')
        self.assertEqual(self.content, '甲🙂你好，世界🌏乙')
        self.edit.insert_text.assert_called_once_with(4, SAMPLE, len(SAMPLE.encode()))
        self.edit.delete_text.assert_called_once_with(2, 4)
        self.assertEqual(self.api.Text.get_text.call_args_list, [call(self.field, 4, 10), call(self.field, 2, 8)])

    def test_invalid_drafts_and_single_line_newlines_never_reach_the_bus(self):
        self.field.states.add(self.s.SINGLE_LINE)
        for value in (None, '', ' ', 'a\n', '\tX', '\x00', '\ud800', 'a' * 32768):
            with self.subTest(value=repr(value)[:10]):
                destination = self.capture()
                self.assertEqual(destination.insert(value), 'manual')
                self.assertEqual(destination.insert(SAMPLE), 'changed')
        self.edit.insert_text.assert_not_called()
        self.move(2)
        self.field.states.remove(self.s.SINGLE_LINE)
        self.field.states.add(self.s.MULTI_LINE)
        self.assertEqual(self.capture().insert('甲\n乙'), 'inserted')
        self.assertEqual(self.content, '甲🙂甲\n乙旧文乙')
        self.edit.delete_text.assert_not_called()

    def test_only_explicit_multiline_controls_allow_line_breaks(self):
        unknown = self.capture()
        self.assertTrue(unknown.single_line)
        self.assertEqual(unknown.insert('a\nb'), 'manual')
        self.field.states.add(self.s.SINGLE_LINE)
        single = self.capture()
        self.assertTrue(single.single_line)
        self.field.states.add(self.s.MULTI_LINE)
        self.assertEqual(target.capture(), (None, 'unsupported'))
        self.field.states.remove(self.s.SINGLE_LINE)
        self.assertFalse(self.capture().single_line)
        self.assertEqual(single.insert(SAMPLE), 'changed')
        self.edit.insert_text.assert_not_called()

    def test_missing_bus_leaves_manual_copy(self):
        self.connection.side_effect = ImportError()
        self.assertFalse(target.available())
        self.assertEqual(target.capture(), (None, 'manual'))

    def test_protected_targets_rejected_before_querying_text(self):
        self.field.get_role.return_value = self.r.PASSWORD_TEXT
        self.assertEqual(target.capture(), (None, 'protected'))
        self.field.get_role.return_value = self.r.ENTRY
        self.box.get_role.return_value = self.r.TERMINAL
        self.assertEqual(target.capture(), (None, 'protected'))
        self.box.get_role.return_value = self.r.PANEL
        self.box.get_attributes.return_value = {'class': 'xterm-helper-textarea'}
        self.assertEqual(target.capture(), (None, 'protected'))
        self.box.get_attributes.return_value = {}
        self.app.get_name.return_value = 'gnome-terminal-server'
        self.assertEqual(target.capture(), (None, 'protected'))
        self.app.get_name.return_value = 'Receiver'
        self.program.return_value = '/usr/bin/konsole'
        self.assertEqual(target.capture(), (None, 'protected'))
        self.field.get_text_iface.assert_not_called()

    def test_multiple_selections_and_invalid_ranges(self):
        self.text.get_n_selections.return_value = 2
        self.assertEqual(target.capture(), (None, 'unsupported'))
        self.text.get_n_selections.return_value = 1
        for start, end in ((-1, 4), (4, 20), (4, 3), (1, 3)):
            self.api.Text.get_selection.return_value = SimpleNamespace(start_offset=start, end_offset=end)
            self.assertEqual(target.capture(), (None, 'unsupported'))

    def test_probe_never_inspects_unrelated_processes(self):
        self.assertEqual(target.capture(expected_pid=os.getpid()), (None, 'unsupported'))
        self.app.get_child_count.assert_not_called()

    def test_ambiguous_focus_or_active_window(self):
        destination = self.capture()
        other = node(self.box, self.r.TEXT, self.s.FOCUSED)
        self.assertEqual(target.capture(), (None, 'unsupported'))
        self.assertEqual(destination.insert(SAMPLE), 'changed')
        self.edit.insert_text.assert_not_called()
        other.states.clear()
        node(self.app, self.r.FRAME, self.s.ACTIVE)
        self.assertEqual(target.capture(), (None, 'unsupported'))

    def test_wait_for_actual_focus_without_changing_it(self):
        destination = self.capture()
        self.window.states.clear()
        self.assertFalse(destination.same_window())
        self.assertFalse(destination.focused())
        self.window.states.add(self.s.ACTIVE)
        self.field.states.remove(self.s.FOCUSED)
        self.assertTrue(destination.same_window())
        self.assertFalse(destination.focused())
        self.field.states.add(self.s.FOCUSED)
        self.assertTrue(destination.focused())

    def test_launcher_revalidation_does_not_rebind_the_field_or_consume_confirmation(self):
        destination = self.capture()
        self.window.states.clear()
        self.assertFalse(destination.unchanged())
        self.window.states.add(self.s.ACTIVE)
        self.assertTrue(destination.unchanged())
        self.assertEqual(destination.insert(SAMPLE), 'inserted')
        self.assertFalse(destination.unchanged())
        self.receiver()
        destination = self.capture()
        self.move(4)
        self.assertTrue(destination.focused())
        self.assertFalse(destination.unchanged())
        self.assertEqual(destination.insert(SAMPLE), 'changed')
        self.edit.insert_text.assert_not_called()

    def test_stale_destination(self):
        for reason, change in {
            'window': lambda: self.window.states.clear(),
            'document': lambda: setattr(self.window.get_name, 'return_value', 'Another document'),
            'focus': lambda: self.field.states.remove(self.s.FOCUSED),
            'read only': lambda: self.field.states.add(self.s.READ_ONLY),
            'editable': lambda: self.field.states.remove(self.s.EDITABLE),
            'password': lambda: self.field.get_attributes.return_value.update({'text-input-type': 'password'}),
            'owner': lambda: setattr(self.field.get_process_id, 'return_value', os.getpid()),
            'parent': lambda: setattr(self.field.get_parent, 'return_value', self.app),
            'count': lambda: setattr(self, 'content', self.content + '!'),
            'selection': lambda: self.move(4),
            'caret': lambda: self.move(1),
        }.items():
            with self.subTest(reason=reason):
                self.receiver()
                destination = self.capture()
                change()
                self.assertEqual(destination.insert(SAMPLE), 'changed')
                self.edit.insert_text.assert_not_called()

    def test_failed_insert_cannot_delete_old_text(self):
        self.edit.insert_text.side_effect = [False, TimeoutError()]
        for _ in range(2):
            destination = self.capture()
            self.assertEqual(destination.insert(SAMPLE), 'uncertain')
            self.assertEqual(destination.insert(SAMPLE), 'changed')
        self.assertEqual(self.edit.insert_text.call_count, 2)
        self.edit.delete_text.assert_not_called()

    def test_partial_insert_lost_focus_or_moved_caret_stops_replacement(self):
        for reason, change in {
            'focus': lambda: self.field.states.remove(self.s.FOCUSED),
            'caret': lambda: self.move(1),
            'truncated': lambda: setattr(self, 'content', self.content[:-1]),
            'altered': lambda: setattr(self, 'content', self.content.replace('🌏', 'X')),
        }.items():
            with self.subTest(reason=reason):
                self.receiver()
                destination = self.capture()

                def interrupted(*args):
                    self.insert(*args)
                    change()
                    return True

                self.edit.insert_text.side_effect = interrupted
                self.assertEqual(destination.insert(SAMPLE), 'uncertain')
                self.edit.delete_text.assert_not_called()

    def test_caret_changed_during_readback_stops_deletion(self):
        def read(field, start, end):
            self.move(2)
            return self.content[start:end]

        self.api.Text.get_text.side_effect = read
        self.assertEqual(self.capture().insert(SAMPLE), 'uncertain')
        self.edit.delete_text.assert_not_called()

    def test_expanded_multiline_selection_must_preserve_anchor_and_direction(self):
        for start, caret in ((1, 10), (2, 2)):
            with self.subTest(start=start, caret=caret):
                self.receiver()
                self.field.states.add(self.s.MULTI_LINE)

                def change_selection(*args):
                    self.insert(*args)
                    self.text.get_n_selections.return_value = 1
                    self.text.get_caret_offset.return_value = caret
                    self.api.Text.get_selection.return_value = SimpleNamespace(start_offset=start, end_offset=10)
                    return True

                self.edit.insert_text.side_effect = change_selection
                self.assertEqual(self.capture().insert(SAMPLE), 'uncertain')
                self.edit.delete_text.assert_not_called()
                self.api.Text.set_caret_offset.assert_not_called()

    def test_uncertain_deletion_never_retries(self):
        self.edit.delete_text.side_effect = TimeoutError()
        destination = self.capture()
        self.assertEqual(destination.insert(SAMPLE), 'uncertain')
        self.assertEqual(destination.insert(SAMPLE), 'changed')
        self.edit.delete_text.assert_called_once_with(2, 4)

    def test_positive_delete_reply_alone_does_not_prove_replacement(self):
        self.edit.delete_text.side_effect = None
        self.edit.delete_text.return_value = True
        self.assertEqual(self.capture().insert(SAMPLE), 'uncertain')
        self.assertEqual(self.content, '甲🙂旧文你好，世界🌏乙')
        self.edit.delete_text.assert_called_once_with(2, 4)
