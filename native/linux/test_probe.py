"""Portable failure tests for the gap between AT-SPI insertion and deletion."""

import unittest
from unittest.mock import Mock

from probe import Failure, SAMPLE, SEED, Target, confirm_once


class ReplacementTest(unittest.TestCase):
    def setUp(self):
        self.receiver = Mock()
        self.field = Mock()
        self.edit = self.field.get_editable_text_iface.return_value
        self.original = Target(self.field, 2, 4, 4)
        self.inserted = Target(self.field, 10, 10, 10)
        self.receiver.contents.side_effect = [SEED, '甲🙂旧文你好，世界🌏乙']
        self.receiver.focused.side_effect = [self.original, self.inserted]
        self.confirm = confirm_once(self.receiver, self.original)

    def expect_stop(self, reason):
        with self.assertRaisesRegex(Failure, reason):
            self.confirm()
        with self.assertRaisesRegex(Failure, 'confirmation consumed'):
            self.confirm()
        self.edit.insert_text.assert_called_once_with(4, SAMPLE, len(SAMPLE.encode()))
        self.edit.delete_text.assert_not_called()

    def test_uncertain_insertion_preserves_old_text(self):
        self.edit.insert_text.return_value = False
        self.expect_stop('insertion uncertain')

    def test_focus_lost_between_operations(self):
        self.receiver.focused.side_effect = [self.original, Target(Mock(), 10, 10, 10)]
        self.expect_stop('interrupted replacement')

    def test_caret_moved_between_operations(self):
        self.receiver.focused.side_effect = [self.original, Target(self.field, 1, 1, 1)]
        self.expect_stop('interrupted replacement')

    def test_partial_insertion(self):
        self.receiver.contents.side_effect = [SEED, '甲🙂旧文你好乙']
        self.expect_stop('interrupted replacement')

    def test_uncertain_deletion_never_retries(self):
        self.edit.delete_text.return_value = False
        with self.assertRaisesRegex(Failure, 'deletion uncertain'):
            self.confirm()
        with self.assertRaisesRegex(Failure, 'confirmation consumed'):
            self.confirm()
        self.edit.delete_text.assert_called_once_with(2, 4)
