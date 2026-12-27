import base64
import io
import struct
import sys
import unittest
import wave
from unittest.mock import Mock, patch

from microphone import Microphone, PCM


PARAMS = dict(token=6, duration=1, cloud='', start='Start', cancel='Cancel', detail='Audio information')


def microphone(gst, glib=None):
    toolkit = Mock(GLib=glib or Mock())
    with patch.dict(sys.modules, {'gi.repository': toolkit}), patch('microphone.audio_backend', return_value=gst):
        return Microphone(Mock(), Mock(), Mock())


class RecordingTest(unittest.TestCase):
    def test_meter_and_wav_are_bounded_and_preserve_pcm(self):
        pcm = PCM(1)
        sample = struct.pack('<h', -16384)
        self.assertIsNone(pcm.append(sample * 799))
        self.assertEqual(pcm.append(sample), .5)
        self.assertEqual(pcm.append(b'\0' * 32000), 0)
        self.assertTrue(pcm.full)
        with self.assertRaisesRegex(ValueError, 'incomplete'):
            pcm.append(b'\0')
        with wave.open(io.BytesIO(base64.b64decode(pcm.encode())), 'rb') as wav:
            self.assertEqual(wav.getparams()[:4], (1, 2, 16000, 16000))
            self.assertEqual(wav.readframes(16000), sample * 800 + b'\0' * 30400)

    def test_declining_cloud_consent_never_opens_audio(self):
        mic = microphone(Mock())
        mic.start(Mock(), 9, dict(PARAMS, cloud='Cloud provider'))
        self.assertTrue(mic.confirming)
        mic._confirmed(mic.dialog, mic.gtk.ResponseType.CANCEL, Mock())
        mic.gst.parse_launch.assert_not_called()
        self.assertFalse(mic.confirming)
        mic.reply.assert_called_once_with(9, None, 'cancelled')

    def test_focus_lost_while_confirming_closes_without_capture(self):
        mic = microphone(Mock())
        window = Mock()
        mic.start(window, 9, dict(PARAMS, cloud='Cloud provider'))
        mic._confirmed(mic.dialog, mic.gtk.ResponseType.ACCEPT, window)
        window.is_active.return_value = False
        mic._focus(window, 0)
        mic.gst.parse_launch.assert_not_called()
        mic.reply.assert_called_once_with(9, None, 'cancelled')

    def test_mismatched_tokens_and_interruption_discard(self):
        mic = microphone(Mock())
        mic.start(Mock(), 9, PARAMS)
        pipeline = mic.pipeline
        mic.discard(5)
        self.assertIs(mic.pipeline, pipeline)
        mic.pcm.append(b'\x01\x00')
        mic.pending = None
        mic._fail('interrupted')
        mic.signal.assert_called_once_with('interrupted', {'token': 6})
        pipeline.set_state.assert_called_with(mic.gst.State.NULL)
        self.assertIsNone(mic.pcm)
        mic.stop(10, 6)
        mic.reply.assert_called_once_with(10, None, 'cancelled')

    def test_invalid_duration_and_unavailable_backend(self):
        mic = microphone(None)
        mic.start(Mock(), 9, dict(PARAMS, duration=121))
        mic.reply.assert_called_with(9, None, 'cancelled')
        mic.start(Mock(), 10, PARAMS)
        mic.reply.assert_called_with(10, None, 'deviceMissing')
        self.assertEqual(mic.status, 'unavailable')

    def test_a_reconnected_device_is_rechecked_without_recording(self):
        mic = microphone(Mock())
        monitor = mic.gst.DeviceMonitor.new.return_value
        monitor.get_devices.side_effect = [[], ['source']]
        with patch('microphone.time.monotonic', side_effect=[100, 100, 130, 130]):
            self.assertEqual(mic.status, 'unavailable')
            self.assertEqual(mic.status, 'prompt')
        mic.gst.parse_launch.assert_not_called()

    def test_gstreamer_with_synthetic_audio(self):
        try:
            import gi
            gi.require_version('Gst', '1.0')
            from gi.repository import GLib, Gst
            Gst.init(None)
        except (ImportError, ValueError, OSError):
            self.skipTest('GStreamer introspection unavailable')
        if not Gst.ElementFactory.find('audiotestsrc') or not Gst.ElementFactory.find('appsink'):
            self.skipTest('GStreamer test source or sink unavailable')
        mic = microphone(Gst, GLib)
        self.addCleanup(mic.discard)
        window = Mock()
        loop = GLib.MainLoop()
        mic.signal.side_effect = lambda *_: loop.quit()
        parse = Gst.parse_launch

        def simulated(description):
            self.assertTrue(description.startswith('pulsesrc !'))
            return parse('audiotestsrc is-live=true !' + description.split('!', 1)[1])

        with patch.object(Gst, 'parse_launch', simulated):
            mic.start(window, 9, PARAMS)
        GLib.timeout_add(3000, loop.quit)
        loop.run()
        mic.reply.assert_called_once_with(9)
        self.assertGreater(mic.signal.call_args.args[1]['level'], 0)
        mic.stop(10, 6)
        self.assertIsNone(mic.pipeline)
        self.assertGreater(len(base64.b64decode(mic.reply.call_args.args[1])), 44)
