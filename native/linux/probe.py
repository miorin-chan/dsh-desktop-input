"""Run a fixed-text AT-SPI experiment against our own GTK 3 child only."""

import argparse
import json
import os
import select
import subprocess
import sys
import time

import target


SEED = '甲🙂旧文乙'
SAMPLE = '你好，世界🌏'
DISPLAYS = {'x11': 'GdkX11Display', 'wayland': 'GdkWaylandDisplay'}


class Failure(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise Failure(reason)


def serve(extra):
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

    if extra:
        view = Gtk.TextView()
        view.set_size_request(320, 100)
        view.connect('key-press-event', key_pressed)
        view.connect('paste-clipboard', count, 'sendKeys')
        buffer = view.get_buffer()
        buffer.connect('changed', count, 'changes')
        box.add(view)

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
        elif extra and command in ('multiline', 'multiline-replace', 'multiline-reverse'):
            view.grab_focus()
            buffer.set_text(SEED)
            buffer.select_range(buffer.get_iter_at_offset(4 if command == 'multiline-replace' else 2),
                                buffer.get_iter_at_offset(4 if command == 'multiline-reverse' else 2))
            counts.update(changes=0, sendKeys=0)
        elif extra and command == 'password':
            entries[0].set_visibility(False)
            entries[0].grab_focus_without_selecting()
        elif command != 'observe':
            Gtk.main_quit()
            return False
        result = dict(counts, active=window.is_active(), focus=entries[1].has_focus(),
                      first=entries[0].get_text(), second=entries[1].get_text(),
                      caret=entries[0].get_position())
        if extra:
            result.update(body=buffer.get_text(*buffer.get_bounds(), True),
                          cursor=buffer.get_iter_at_mark(buffer.get_insert()).get_offset(),
                          selected=buffer.get_has_selection())
        reply(result)
        return True

    window.connect('destroy', Gtk.main_quit)
    window.show_all()
    window.present()
    GLib.io_add_watch(sys.stdin, GLib.IO_IN | GLib.IO_HUP, respond)
    reply(window.get_display().__gtype__.name)
    Gtk.main()


def exercise(child, request):
    for case, expected, changes, caret in (
        ('insert', '甲🙂你好，世界🌏旧文乙', 1, 8),
        ('replace', '甲🙂你好，世界🌏乙', 2, 8),
        ('focus-changed', SEED, 0, 2),
        ('caret-moved', SEED, 0, 1),
    ):
        initial = request('replace' if case == 'replace' else 'insert')
        require(initial['first'] == initial['second'] == SEED, f'{case}: unexpected fixture contents')
        # The registry may not yet have seen the new app. Only acquisition is retried.
        deadline = time.monotonic() + 10
        while True:
            require(child.poll() is None, 'test process exited')
            destination, problem = target.capture(expected_pid=child.pid)
            if destination is not None:
                break
            require(time.monotonic() < deadline, f'{case}: test field unavailable ({problem})')
            time.sleep(0.1)
        require(destination.single_line, f'{case}: single-line field not detected')
        if not changes:
            request(case)
        require(child.poll() is None, 'test process exited')
        outcome = destination.insert(SAMPLE)
        require(outcome == ('inserted' if changes else 'changed'), f'{case}: wrong delivery decision ({outcome})')
        require(destination.insert(SAMPLE) == 'changed', f'{case}: confirmation reused')
        result = request('observe')
        expected_result = dict(first=expected, second=SEED, caret=caret, changes=changes,
                               active=True, focus=case == 'focus-changed', sendKeys=0)
        differences = [key for key in expected_result if result[key] != expected_result[key]]
        require(not differences, f'{case}: mismatch in {", ".join(differences)}')
        print(f'PASS {case} changes={changes} sendKeys=0', flush=True)


def exercise_extra(child, request):
    draft = '中🙂\n第二行'
    for case, changes, end in (('multiline', 1, 2), ('multiline-replace', 2, 4), ('multiline-reverse', 2, 4)):
        request(case)
        destination, problem = target.capture(expected_pid=child.pid)
        require(destination and child.poll() is None, f'{case}: capture failed ({problem})')
        require(not destination.single_line, f'{case}: expected a multiline field')
        outcome = destination.insert(draft)
        result = request('observe')
        require(outcome == 'inserted' and not result['selected'] and result['body'] == SEED[:2] + draft + SEED[end:]
                and result['cursor'] == 2 + len(draft) and result['changes'] == changes and not result['sendKeys'],
                f'{case}: {outcome}, changes={result["changes"]} caret={result["cursor"]} sendKeys={result["sendKeys"]}')
        print(f'PASS {case} changes={changes} sendKeys=0', flush=True)
    request('password')
    require(target.capture(expected_pid=child.pid) == (None, 'protected'), 'password field not protected')
    print('PASS password protected', flush=True)


def run(backend, extra):
    env = dict(os.environ, GDK_BACKEND=backend)
    command = [sys.executable, __file__, '--fixture'] + (['--extra'] if extra else [])
    with subprocess.Popen(command, env=env, text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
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
            require(target.available(), 'AT-SPI unavailable')
            deadline = time.monotonic() + 8
            if not request('observe')['active']:
                print('Click the test window within 8 seconds.', flush=True)
            while not request('observe')['active']:
                require(time.monotonic() < deadline, 'test window not activated')
                time.sleep(0.1)
            exercise(child, request)
            if extra:
                exercise_extra(child, request)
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
    parser.add_argument('--extra', action='store_true', help='also check multiline editing and password rejection')
    args = parser.parse_args()
    try:
        if args.fixture:
            serve(args.extra)
        elif args.backend:
            run(args.backend, args.extra)
        else:
            parser.error('specify x11 or wayland')
    except (Failure, ImportError, ValueError, RuntimeError, OSError) as error:
        sys.exit(f'FAIL {error}')
