"""Consent before opening PulseAudio, in-memory 16 kHz PCM and GStreamer teardown."""

import base64
import io
import math
import struct
import time
import wave

from host import valid_id


class PCM:
    def __init__(self, seconds):
        self.limit = int(seconds * 16000) * 2
        self.samples = bytearray()
        self.meter_offset = 0

    @property
    def full(self):
        return len(self.samples) == self.limit

    def append(self, samples):
        if len(samples) % 2:
            raise ValueError('incomplete sample')
        self.samples.extend(samples[:self.limit - len(self.samples)])
        level = None
        while self.meter_offset + 1600 <= len(self.samples):
            values = struct.unpack_from('<800h', self.samples, self.meter_offset)
            level = math.sqrt(sum(i * i for i in values) / 800) / 32768
            self.meter_offset += 1600
        return level

    def encode(self):
        with io.BytesIO() as buffer:
            with wave.open(buffer, 'wb') as wav:
                wav.setparams((1, 2, 16000, 0, 'NONE', ''))
                wav.writeframes(self.samples)
            return base64.b64encode(buffer.getvalue()).decode('ascii')


def audio_backend():
    try:
        import gi
        gi.require_version('Gst', '1.0')
        from gi.repository import Gst
        Gst.init(None)
        if all(Gst.ElementFactory.find(name) for name in ('pulsesrc', 'audioconvert', 'audioresample', 'appsink')):
            return Gst
    except (ImportError, ValueError, OSError, RuntimeError):
        pass
    return None


class Microphone:
    def __init__(self, reply, signal, changed):
        from gi.repository import GLib, Gtk
        self.glib, self.gtk = GLib, Gtk
        self.gst = audio_backend()
        self.reply, self.signal, self.changed = reply, signal, changed
        self.token = self.pending = self.pcm = None
        self.pipeline = self.timer = self.dialog = None
        self.access = 'prompt' if self.gst else 'unavailable'
        self.next_probe = 0

    @property
    def status(self):
        if self.gst and not self.pipeline and time.monotonic() >= self.next_probe:
            # Probe device metadata only. No audio stream before the user's start request.
            self.next_probe = time.monotonic() + 20
            monitor = self.gst.DeviceMonitor.new()
            if monitor.add_filter('Audio/Source', None):
                if not monitor.get_devices():
                    self.access = 'unavailable'
                elif self.access in ('unavailable', 'denied'):
                    self.access = 'prompt'
        return self.access

    @property
    def confirming(self):
        return self.dialog is not None

    def start(self, window, serial, params):
        duration = params.get('duration')
        token = params.get('token')
        cloud = params.get('cloud')
        if (not window.is_active() or self.token is not None or not valid_id(token)
                or not isinstance(cloud, str) or type(duration) not in (int, float) or not 1 <= duration <= 120):
            return self.reply(serial, None, 'cancelled')
        if not self.gst:
            return self.reply(serial, None, 'deviceMissing')
        self.token, self.pending = token, serial
        self.duration = duration
        if not cloud:
            return self._open(window)
        gtk = self.gtk
        dialog = gtk.MessageDialog(transient_for=window, modal=True, text=cloud)
        self.dialog = dialog
        dialog.format_secondary_text(params['detail'])
        dialog.add_button(params['cancel'], gtk.ResponseType.CANCEL)
        dialog.add_button(params['start'], gtk.ResponseType.ACCEPT)
        dialog.set_default_response(gtk.ResponseType.CANCEL)
        dialog.connect('response', self._confirmed, window)
        dialog.show_all()

    def _confirmed(self, dialog, response, window):
        if dialog is not self.dialog:
            return
        if response != self.gtk.ResponseType.ACCEPT:
            self.discard()
            return
        dialog.hide()
        self.timer = self.glib.timeout_add(25, self._focus, window, time.monotonic() + .6)

    def _focus(self, window, deadline):
        if not window.is_active() and time.monotonic() < deadline:
            return True
        self.dialog.destroy()
        self.timer = self.dialog = None
        self._open(window)
        return False

    def _open(self, window):
        if not window.is_active():
            self.discard()
            return
        gst = self.gst
        self.pcm = PCM(self.duration)
        try:
            self.pipeline = gst.parse_launch(
                'pulsesrc ! audioconvert ! audioresample ! audio/x-raw,format=S16LE,channels=1,rate=16000 '
                '! appsink name=pcm sync=false max-buffers=16')
            self.sink = self.pipeline.get_by_name('pcm')
            self.pipeline.set_state(gst.State.PLAYING)
            self.deadline = time.monotonic() + 5
            self.timer = self.glib.timeout_add(25, self._tick, window)
        except self.glib.Error:
            self._fail('unavailable')

    def _tick(self, window):
        self.timer = None
        if not window.is_active():
            self._fail('cancelled')
            return False
        if self._interrupted():
            return False
        for _ in range(16):
            sample = self.sink.emit('try-pull-sample', 0)
            if not sample:
                break
            buffer = sample.get_buffer()
            if not buffer or buffer.get_size() % 2:
                self._fail('interrupted')
                return False
            level = self.pcm.append(buffer.extract_dup(0, buffer.get_size()))
            self.last_sample = time.monotonic()
            if self.pending and self.pcm.samples:
                self.access = 'granted'
                self.changed()
                self.deadline = time.monotonic() + self.duration
                self.reply(self.pending)
                self.pending = None
            if level is not None:
                self.signal('level', dict(token=self.token, level=level))
            if self.pcm.full:
                break
        if not self.pending and time.monotonic() - self.last_sample > 2:
            self._fail('interrupted')
        elif self.pcm.full or time.monotonic() >= self.deadline:
            if self.pending:
                self._fail('deviceMissing')
            else:
                self._release()
        else:
            self.timer = self.glib.timeout_add(25, self._tick, window)
        return False

    def _interrupted(self):
        gst = self.gst
        message = self.pipeline.get_bus().pop_filtered(gst.MessageType.ERROR | gst.MessageType.EOS)
        if not message:
            return False
        reason = 'deviceMissing'
        if message.type == gst.MessageType.ERROR:
            error, _ = message.parse_error()
            if error.matches(gst.ResourceError.quark(), gst.ResourceError.NOT_AUTHORIZED):
                reason = 'permission'
        self._fail(reason)
        return True

    def _fail(self, reason):
        token, pending = self.token, self.pending
        self.pending = None
        self.discard()
        if reason != 'cancelled':
            self.access = 'denied' if reason == 'permission' else 'unavailable'
            self.next_probe = time.monotonic() + 20
            self.changed()
        if pending:
            self.reply(pending, None, reason)
        else:
            self.signal('interrupted', dict(token=token))

    def _release(self):
        if self.timer:
            self.glib.source_remove(self.timer)
            self.timer = None
        if self.pipeline:
            self.pipeline.set_state(self.gst.State.NULL)
            self.pipeline = self.sink = None

    def discard(self, token=None):
        if token is not None and token != self.token:
            return
        self._release()
        if self.dialog:
            self.dialog.destroy()
            self.dialog = None
        if self.pending:
            self.reply(self.pending, None, 'cancelled')
        self.token = self.pending = self.pcm = None

    def stop(self, serial, token):
        if token != self.token or not self.pcm or self.pending or (self.pipeline and self._interrupted()):
            return self.reply(serial, None, 'cancelled')
        self._release()
        encoded = self.pcm.encode()
        self.discard()
        self.reply(serial, encoded)
