"""Protocol tests use real OS pipes without a graphical session."""

import json
import os
import unittest
from unittest.mock import Mock, call, patch

from host import Host


class HostTest(unittest.TestCase):
    def setUp(self):
        self.reader, self.writer = os.pipe()
        self.addCleanup(os.close, self.reader)
        self.addCleanup(os.close, self.writer)
        self.event, self.reply, self.quit = Mock(), Mock(), Mock()
        glib = Mock(IO_IN=1, IO_OUT=4, IO_ERR=8, IO_HUP=16)
        with patch('host.os.set_blocking'):
            self.host = Host(glib, self.writer, self.event, self.reply, self.quit)

    def packets(self):
        self.assertFalse(self.host._write(self.writer, 0))
        return [json.loads(line) for line in os.read(self.reader, 4096).splitlines()]

    def test_first_report_and_changes_only(self):
        first = dict(accessibility=False, session='wayland', microphone='prompt', shortcuts='unsupported')
        changed = dict(first, microphone='granted')
        self.host.report(first)
        self.host.report(first)
        self.host.report(changed)
        self.assertEqual(self.packets(), [dict(type='ready', backend='webkitgtk', protocol=1, capabilities=first),
                                          dict(type='capabilities', capabilities=changed)])

    def test_destination_and_surrounding_text_stay_out_of_the_pipe(self):
        self.host.request(1, 'insert', {'text': 'private'})
        self.host.request(2, 'binding', {'name': 'private'})
        self.host.request(3, 'plan', {})
        self.assertEqual(self.packets(), [dict(id=3, method='plan', params={})])
        self.assertEqual(self.reply.call_args_list, [call(1, None, 'unavailable'), call(2, None, 'unavailable')])

    def test_service_shapes_are_checked_before_crossing_the_pipe(self):
        audio = dict(providerId='local', language='zh', audioBase64='AA==')
        passage = dict(revision=0, trigger='manual', text='selected')
        invalid = [
            ('catalog', {'name': 'private'}), ('postProcess', []), ('plan', {'text': 'private'}),
            ('glossary', {'text': 'private'}), ('glossaryVersion', {'workspaceId': 'private'}),
            ('transcribe', dict(audio, target='private')), ('transcribe', dict(audio, language={'name': 'private'})),
            ('transcribe', {'providerId': 'local', 'language': 'zh'}),
            ('polish', dict(passage, selection={'text': 'private'})), ('polish', dict(passage, draft='private')),
            ('polish', dict(passage, trigger='unexpected')), ('polish', dict(passage, text=['private'])),
            *(('polish', dict(passage, revision=value)) for value in (-1, 2**53, 1.5, True)),
        ]
        for method, params in invalid:
            with self.subTest(method=method, params=params):
                self.host.request(1, method, params)
                self.reply.assert_called_with(1, None, 'unavailable')
                self.assertFalse(self.host.outgoing)
                self.assertFalse(self.host.pending)
        accepted = [('catalog', {}), ('postProcess', {}), ('transcribe', audio), ('polish', passage),
                    ('glossary', {}), ('glossaryVersion', {}),
                    ('polish', dict(passage, revision=2**53 - 1, trigger='auto', selection=False))]
        for serial, (method, params) in enumerate(accepted, 1):
            self.host.request(serial, method, params)
        self.assertEqual(self.packets(), [dict(id=i, method=method, params=params)
                                          for i, (method, params) in enumerate(accepted, 1)])

    def test_hide_cancels_outstanding_work_and_rejects_late_results(self):
        self.host.request(1, 'catalog', {})
        self.host.request(2, 'polish', dict(trigger='manual', text='selected', revision=1))
        self.host.receive({'id': 1, 'value': {'ok': True}})
        self.host.clear()
        self.host.receive({'id': 2, 'value': 'late'})
        self.assertEqual(self.packets()[-1], dict(id=2, method='cancel'))
        self.assertEqual(self.reply.call_args_list, [call(1, {'ok': True}, None), call(2, None, 'cancelled')])

    def test_read_fragments_multiple_packets_and_eof(self):
        os.write(self.writer, b'{"event":"locale","val')
        self.assertTrue(self.host._read(self.reader, 0))
        self.event.assert_not_called()
        os.write(self.writer, b'ue":"de"}\n{"event":"autoDictate","value":true}\n')
        self.assertTrue(self.host._read(self.reader, 0))
        self.assertEqual(self.event.call_args_list, [call('locale', 'de'), call('autoDictate', True)])
        with patch('host.os.read', return_value=b''):
            self.assertFalse(self.host._read(self.reader, 0))
            self.quit.assert_called_once()

    def test_oversized_partial_response_stops_reader(self):
        os.write(self.writer, b'{"id":1')
        with patch('host.MAX_RESPONSE', 6):
            self.assertFalse(self.host._read(self.reader, 0))
        self.quit.assert_called_once()
