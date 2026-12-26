"""Run a fixed-text AT-SPI experiment against our own GTK 3 child only."""

import argparse
import json
import os
import select
import subprocess
import sys
import time
from dataclasses import dataclass


SEED = '甲🙂旧文乙'
SAMPLE = '你好，世界🌏'
DISPLAYS = {'x11': 'GdkX11Display', 'wayland': 'GdkWaylandDisplay'}


class Failure(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise Failure(reason)


def serve():
    import gi
    gi.require_version('Gtk', '3.0')
    gi.require_version('Gdk', '3.0')
    from gi.repository import Gdk, Gtk, GLib

    window = Gtk.Window(title='DSH Desktop Input · Linux probe')
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8, margin=16)
    window.add(box)
    entries = [Gtk.Entry(), Gtk.Entry()]
    counts = {'changes': 0, 'sendKeys': 0}

    def count(widget, name):
        counts[name] += 1

    def key_pressed(widget, event):
        if event.keyval in (Gdk.KEY_Return, Gdk.KEY_KP_Enter, Gdk.KEY_ISO_Enter):
            counts['sendKeys'] += 1
        return False

    for index, entry in enumerate(entries):
        entry.get_accessible().set_name(f'probe-{index}')
        entry.connect('changed', count, 'changes')
        entry.connect('key-press-event', key_pressed)
        entry.connect('activate', count, 'sendKeys')
        entry.connect('paste-clipboard', count, 'sendKeys')
        box.add(entry)

    def reply(data):
        print(json.dumps(data), flush=True)

    def respond(source, condition):
        command = sys.stdin.readline().strip()
        if command in ('insert', 'replace'):
            entries[0].grab_focus_without_selecting()
            for entry in entries:
                entry.set_text(SEED)
                entry.set_position(2)
            # Selecting in a second entry can clear the first PRIMARY selection.
            if command == 'replace':
                entries[0].select_region(2, 4)
            counts.update(changes=0, sendKeys=0)
        elif command == 'focus-changed':
            entries[1].grab_focus_without_selecting()
        elif command == 'caret-moved':
            entries[0].set_position(1)
        elif command != 'observe':
            Gtk.main_quit()
            return False
        reply(dict(counts, active=window.is_active(), focus=entries[1].has_focus(),
                   first=entries[0].get_text(), second=entries[1].get_text(),
                   caret=entries[0].get_position()))
        return True

    window.connect('destroy', Gtk.main_quit)
    window.show_all()
    window.present()
    GLib.io_add_watch(sys.stdin, GLib.IO_IN | GLib.IO_HUP, respond)
    reply(window.get_display().__gtype__.name)
    Gtk.main()


def children(node):
    for i in range(node.get_child_count()):
        child = node.get_child_at_index(i)
        if child is not None:
            yield child


def find_fields(atspi, pid):
    # Never traverse another application's windows, controls or text.
    desktop = atspi.get_desktop(0)
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        for app in children(desktop):
            if app.get_process_id() != pid:
                continue
            for window in children(app):
                fields = {node.get_name(): node for box in children(window) for node in children(box)}
                if 'probe-0' in fields and 'probe-1' in fields:
                    return window, (fields['probe-0'], fields['probe-1'])
        time.sleep(0.1)
    raise Failure('test fields unavailable on the AT-SPI bus')


@dataclass(frozen=True)
class Target:
    field: object
    start: int
    end: int
    caret: int


class Receiver:
    def __init__(self, atspi, child):
        self.child = child
        self.state = atspi.StateType
        self.text = atspi.Text
        self.window, self.fields = find_fields(atspi, child.pid)

    def contents(self, field):
        # Qualify the interface: Accessible.get_text() has a different signature.
        return self.text.get_text(field, 0, -1)

    def focused(self):
        require(self.child.poll() is None, 'test process exited')
        self.window.clear_cache()
        require(self.window.get_state_set().contains(self.state.ACTIVE), 'test window inactive')
        active = []
        for field in self.fields:
            field.clear_cache()
            states = field.get_state_set()
            if states.contains(self.state.FOCUSED):
                require(states.contains(self.state.EDITABLE) and states.contains(self.state.ENABLED),
                        'test field not writable')
                active.append(field)
        require(len(active) == 1, 'ambiguous test focus')
        field = active[0]
        text = field.get_text_iface()
        require(text is not None, 'test field has no text interface')
        caret = text.get_caret_offset()
        selections = text.get_n_selections()
        require(selections in (0, 1) and caret >= 0, 'unsupported selection')
        if selections:
            span = self.text.get_selection(text, 0)
            return Target(field, span.start_offset, span.end_offset, caret)
        return Target(field, caret, caret, caret)


def confirm_once(receiver, original):
    used = False

    def confirm():
        nonlocal used
        require(not used, 'confirmation consumed')
        used = True
        field = original.field
        edit = field.get_editable_text_iface()
        require(edit is not None, 'no editable text interface')
        require(receiver.contents(field) == SEED, 'test contents changed')
        if receiver.focused() != original:
            return False
        # AT-SPI offsets count characters, but InsertText takes a UTF-8 byte length.
        # Insert first so an unsuccessful insertion can never erase the selection.
        end = original.end
        require(edit.insert_text(end, SAMPLE, len(SAMPLE.encode())), 'insertion uncertain')
        if original.start != end:
            intermediate = SEED[:end] + SAMPLE + SEED[end:]
            pos = end + len(SAMPLE)
            require(receiver.contents(field) == intermediate and receiver.focused() == Target(field, pos, pos, pos),
                    'interrupted replacement')
            require(edit.delete_text(original.start, end), 'deletion uncertain')
        pos = original.start + len(SAMPLE)
        require(receiver.focused() == Target(field, pos, pos, pos), 'focus or caret changed after write')
        return True

    return confirm


def exercise(receiver, request):
    for case, expected, changes, caret in (
        ('insert', '甲🙂你好，世界🌏旧文乙', 1, 8),
        ('replace', '甲🙂你好，世界🌏乙', 2, 8),
        ('focus-changed', SEED, 0, 2),
        ('caret-moved', SEED, 0, 1),
    ):
        request('replace' if case == 'replace' else 'insert')
        end = 4 if case == 'replace' else 2
        target = receiver.focused()
        require(target == Target(receiver.fields[0], 2, end, end),
                f'{case}: initial selection {target.start}..{target.end} caret={target.caret}')
        confirm = confirm_once(receiver, target)
        if not changes:
            request(case)
        require(confirm() == bool(changes), f'{case}: wrong delivery decision')
        result = request('observe')
        expected_result = dict(first=expected, second=SEED, caret=caret, changes=changes,
                               active=True, focus=case == 'focus-changed', sendKeys=0)
        differences = [key for key in expected_result if result[key] != expected_result[key]]
        require(not differences, f'{case}: mismatch in {", ".join(differences)}')
        print(f'PASS {case} changes={changes} sendKeys=0', flush=True)


def run(backend):
    import gi
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi

    env = dict(os.environ, GDK_BACKEND=backend)
    with subprocess.Popen([sys.executable, __file__, '--fixture'], env=env, text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
        def request(command=None):
            if command:
                print(command, file=child.stdin, flush=True)
            require(select.select([child.stdout], [], [], 12)[0], 'test process timed out')
            line = child.stdout.readline()
            require(line, 'GTK fixture exited, check display and dependencies')
            return json.loads(line)

        try:
            display = request()
            require(display == DISPLAYS[backend], 'unexpected GTK backend')
            print(f'Backend: {display}', flush=True)
            Atspi.init()
            receiver = Receiver(Atspi, child)
            deadline = time.monotonic() + 8
            if not request('observe')['active']:
                print('Click the test window within 8 seconds.', flush=True)
            while not request('observe')['active']:
                require(time.monotonic() < deadline, 'test window not activated')
                time.sleep(0.1)
            exercise(receiver, request)
        finally:
            child.stdin.close()
            try:
                child.wait(2)
            except subprocess.TimeoutExpired:
                child.kill()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('backend', nargs='?', choices=DISPLAYS)
    parser.add_argument('--fixture', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    try:
        if args.fixture:
            serve()
        elif args.backend:
            run(args.backend)
        else:
            parser.error('specify x11 or wayland')
    except (Failure, ImportError, ValueError, RuntimeError, OSError) as error:
        sys.exit(f'FAIL {error}')
