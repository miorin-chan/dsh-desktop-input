"""Bounded, newline-delimited private pipe. All callbacks run on the GTK thread."""

import json
import os


QUERIES = ('catalog', 'postProcess', 'plan', 'glossary', 'glossaryVersion')
SERVICES = (*QUERIES, 'transcribe', 'polish')
MAX_REQUEST = 6 * 1024 * 1024
MAX_RESPONSE = 2 * 1024 * 1024


def valid_id(value):
    return type(value) is int and 0 < value < 2**53


def valid_params(method, params):
    # Validate before crossing the pipe. Local destination fields must never reach DSH.
    if not isinstance(params, dict):
        return False
    if method in QUERIES:
        return not params
    if method == 'transcribe':
        return (params.keys() == {'providerId', 'language', 'audioBase64'}
                and all(isinstance(value, str) for value in params.values()))
    if method == 'polish':
        revision = params.get('revision')
        return (params.keys() - {'selection'} == {'revision', 'trigger', 'text'}
                and type(revision) is int and 0 <= revision < 2**53
                and params['trigger'] in ('auto', 'manual') and isinstance(params['text'], str)
                and isinstance(params.get('selection', False), bool))
    return False


class Host:
    def __init__(self, glib, output, event, reply, quit_app):
        self.glib = glib
        self.output = output
        self.event = event
        self.reply = reply
        self.quit_app = quit_app
        self.pending = set()
        self.incoming = bytearray()
        self.outgoing = bytearray()
        self.writing = None
        self.capabilities = None
        os.set_blocking(0, False)
        os.set_blocking(output, False)
        glib.io_add_watch(0, glib.PRIORITY_DEFAULT, glib.IO_IN | glib.IO_HUP | glib.IO_ERR, self._read)

    def _read(self, fd, condition):
        try:
            data = os.read(fd, 64 * 1024)
            if not data:
                self.quit_app()
                return False
            self.incoming.extend(data)
            while b'\n' in self.incoming:
                end = self.incoming.index(10)
                if end > MAX_RESPONSE:
                    raise ValueError()
                self.receive(json.loads(self.incoming[:end]))
                del self.incoming[:end + 1]
            if len(self.incoming) > MAX_RESPONSE:
                raise ValueError()
        except BlockingIOError:
            return True
        except (OSError, ValueError, RecursionError):
            self.quit_app()
            return False
        return True

    def _write(self, fd, condition):
        try:
            written = os.write(fd, self.outgoing)
            del self.outgoing[:written]
        except BlockingIOError:
            return True
        except OSError:
            self.quit_app()
            return False
        if self.outgoing:
            return True
        self.writing = None
        return False

    def send(self, packet):
        data = json.dumps(packet, separators=(',', ':')).encode()
        if len(data) > MAX_REQUEST:
            return False
        if len(self.outgoing) > MAX_REQUEST:
            self.quit_app()
            return False
        self.outgoing.extend(data + b'\n')
        if self.writing is None:
            glib = self.glib
            self.writing = glib.io_add_watch(self.output, glib.PRIORITY_DEFAULT,
                                             glib.IO_OUT | glib.IO_HUP | glib.IO_ERR, self._write)
        return True

    def report(self, capabilities):
        if capabilities == self.capabilities:
            return
        header = (dict(type='ready', protocol=1, backend='webkitgtk')
                  if self.capabilities is None else dict(type='capabilities'))
        self.capabilities = capabilities
        self.send(dict(header, capabilities=capabilities))

    def request(self, serial, method, params):
        if (not valid_id(serial) or not valid_params(method, params) or serial in self.pending or len(self.pending) >= 8
                or not self.send(dict(id=serial, method=method, params=params))):
            self.reply(serial, None, 'unavailable')
            return
        self.pending.add(serial)

    def receive(self, message):
        if not isinstance(message, dict):
            return
        if 'event' in message:
            self.event(message['event'], message.get('value'))
            return
        serial = message.get('id')
        if valid_id(serial) and serial in self.pending:
            self.pending.remove(serial)
            self.reply(serial, message.get('value'), 'unavailable' if message.get('error') else None)

    def cancel(self, serial):
        if serial in self.pending:
            self.pending.remove(serial)
            self.send(dict(id=serial, method='cancel'))
            self.reply(serial, None, 'cancelled')

    def clear(self):
        for serial in self.pending.copy():
            self.cancel(serial)
