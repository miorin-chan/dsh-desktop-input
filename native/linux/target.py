"""One AT-SPI confirmation, owned entirely by the Linux helper."""

import os
import time
from dataclasses import dataclass
from enum import Enum, auto


class _Protected(Exception):
    pass


def _require(condition):
    if not condition:
        raise ValueError('Invalid destination')


def _connect():
    # Keep the editor usable when the optional typelib or session bus is absent.
    import gi
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi

    _require(Atspi.init() in (0, 1))
    Atspi.set_timeout(150, 0)
    desktop = Atspi.get_desktop(0)
    _require(desktop is not None and desktop.get_child_count() >= 0)
    return Atspi, desktop


def available():
    try:
        _connect()
        return True
    except Exception:
        return False


def _states(node):
    node.clear_cache()
    return node.get_state_set()


def _children(node, deadline):
    _require(time.monotonic() < deadline)
    count = node.get_child_count()
    _require(0 <= count <= 1024)
    for i in range(count):
        _require(time.monotonic() < deadline)
        child = node.get_child_at_index(i)
        _require(child is not None)
        yield child


def _active_window(api, desktop, deadline, expected_pid):
    active = None
    for app in _children(desktop, deadline):
        pid = app.get_process_id()
        if pid == os.getpid() or (expected_pid is not None and pid != expected_pid):
            continue
        for window in _children(app, deadline):
            if _states(window).contains(api.StateType.ACTIVE):
                _require(active is None and 0 < pid < 2**31 and window.get_process_id() == pid)
                _require(window.get_role() in (api.Role.FRAME, api.Role.DIALOG, api.Role.WINDOW))
                active = (app, window, pid)
    _require(active is not None)
    return active


def _focused_field(api, window, deadline):
    # Only walk the active window. Incomplete or ambiguous searches never authorize a write.
    pending = [window]
    found = None
    for _ in range(1024):
        if not pending:
            break
        node = pending.pop()
        if node.get_state_set().contains(api.StateType.FOCUSED):
            _require(found is None)
            found = node
        pending.extend(_children(node, deadline))
        _require(len(pending) <= 1024)
    _require(not pending and found is not None)
    return found


def _check_app(name, pid):
    try:
        program = os.path.basename(os.readlink(f'/proc/{pid}/exe'))
    except OSError:
        program = ''
    for identity in (name.casefold(), program.casefold()):
        if 'terminal' in identity or identity.rsplit('.', 1)[-1] in {
            'xterm', 'uxterm', 'alacritty', 'console', 'foot', 'ghostty', 'guake', 'herdr', 'kgx',
            'kitty', 'konsole', 'ptyxis', 'rxvt', 'st', 'tabby', 'terminator', 'tilix', 'urxvt',
            'warp', 'wezterm', 'wezterm-gui', 'yakuake',
        }:
            raise _Protected


def _check_ancestry(api, field, window):
    node = field
    for _ in range(32):
        _require(node is not None)
        if node == window:
            return
        if node.get_role() in (api.Role.PASSWORD_TEXT, api.Role.TERMINAL):
            raise _Protected
        # Some web terminals expose an editable helper textarea. Inspect structural
        # attributes only, never use an accessible field label as the app name.
        attrs = node.get_attributes()
        for key in ('id', 'class', 'input-type', 'text-input-type', 'type', 'xml-roles'):
            value = attrs.get(key, '').casefold()
            if any(tag in value for tag in ('password', 'terminal', 'xterm', 'term-input')):
                raise _Protected
        node = node.get_parent()
    raise ValueError('Unknown window')


@dataclass(frozen=True)
class _Editor:
    app: object
    window: object
    pid: int
    field: object
    name: str
    title: int


def _locate(api, desktop, expected_pid):
    deadline = time.monotonic() + 0.35
    app, window, pid = _active_window(api, desktop, deadline, expected_pid)
    name = app.get_name()
    _require(name)
    _check_app(name, pid)
    field = _focused_field(api, window, deadline)
    # Switching documents can reuse a widget and even the same text offsets.
    # Only compare before the first write, which may itself mark the title dirty.
    return _Editor(app, window, pid, field, name, hash(window.get_name()))


class _Lines(Enum):
    UNKNOWN = auto()
    SINGLE = auto()
    MULTIPLE = auto()


@dataclass(frozen=True)
class _Position:
    start: int
    end: int
    caret: int
    count: int
    lines: _Lines


def _position(api, field):
    state = api.StateType
    flags = _states(field)
    _require(field.get_role() in (api.Role.ENTRY, api.Role.TEXT))
    _require(all(flags.contains(key) for key in (state.FOCUSED, state.EDITABLE, state.ENABLED, state.SHOWING)))
    _require(not any(flags.contains(key) for key in (state.DEFUNCT, state.STALE, state.READ_ONLY)))
    text = field.get_text_iface()
    _require(text is not None and field.get_editable_text_iface() is not None)
    count = text.get_character_count()
    caret = text.get_caret_offset()
    selections = text.get_n_selections()
    _require(selections in (0, 1) and 0 <= caret <= count)
    start = end = caret
    if selections:
        span = api.Text.get_selection(text, 0)
        start, end = span.start_offset, span.end_offset
        _require(0 <= start < end <= count and caret in (start, end))
    single, multi = flags.contains(state.SINGLE_LINE), flags.contains(state.MULTI_LINE)
    _require(not (single and multi))
    lines = _Lines.SINGLE if single else _Lines.MULTIPLE if multi else _Lines.UNKNOWN
    return _Position(start, end, caret, count, lines)


def _valid(text, multiline):
    if not isinstance(text, str) or not text.strip() or len(text) > 32767:
        return False
    for char in text:
        if multiline and char in '\t\n':
            continue
        if (ord(char) < 32 or 127 <= ord(char) <= 159 or 0xd800 <= ord(char) <= 0xdfff
                or (not multiline and char in '\u2028\u2029')):
            return False
    return True


class Destination:
    def __init__(self, api, desktop, expected_pid):
        self._api = api
        self._desktop = desktop
        self._expected_pid = expected_pid
        self._editor = _locate(api, desktop, expected_pid)
        self.name = self._editor.name[:80]
        self._original = self._read()
        self._used = False

    @property
    def single_line(self) -> bool:
        # This is a limit on the next insertion. Only an explicit MULTI_LINE
        # lets the editor accept line breaks, including in dictated text.
        return self._original.lines is not _Lines.MULTIPLE

    def same_window(self):
        editor = self._editor
        try:
            return (_states(editor.window).contains(self._api.StateType.ACTIVE)
                    and editor.window.get_parent() == editor.app and editor.window.get_process_id() == editor.pid)
        except Exception:
            return False

    def focused(self):
        # The UI polls this asynchronously after hiding. Never force another app to the front.
        try:
            return self.same_window() and _states(self._editor.field).contains(self._api.StateType.FOCUSED)
        except Exception:
            return False

    def _read(self):
        editor = self._editor
        _require(self.same_window() and editor.field.get_process_id() == editor.pid)
        _check_ancestry(self._api, editor.field, editor.window)
        return _position(self._api, editor.field)

    def _writable(self):
        _require(_locate(self._api, self._desktop, self._expected_pid) == self._editor)
        edit = self._editor.field.get_editable_text_iface()
        _require(edit is not None and self._read() == self._original)
        return edit

    def unchanged(self) -> bool:
        """Validate the binding after a launcher click without consuming the confirmation."""
        if self._used:
            return False
        try:
            self._writable()
            return True
        except Exception:
            return False

    def _verify(self, offset, count, text, allow_expanded):
        pos = offset + len(text)
        original = self._original
        actual = self._read()
        if allow_expanded and original.lines is _Lines.MULTIPLE and actual.start != actual.end:
            # GtkTextView extends the original selection over the inserted text.
            # Both boundaries and the direction must follow the original exactly.
            caret = pos if original.caret == original.end else original.start
            _require(actual == _Position(original.start, pos, caret, count, original.lines))
        else:
            _require(actual == _Position(pos, pos, pos, count, original.lines))
        # Read only the span just inserted. Accessible.get_text has a different signature.
        _require(self._api.Text.get_text(self._editor.field, offset, pos) == text)
        # GetText is another remote call. Revalidate after it, before deleting anything.
        _require(self._read() == actual)
        return actual.start != actual.end

    def insert(self, text):
        if self._used:
            return 'changed'
        self._used = True
        original = self._original
        if not _valid(text, not self.single_line):
            return 'manual'
        try:
            edit = self._writable()
        except Exception:
            return 'changed'

        # AT-SPI positions count characters, InsertText's length counts UTF-8 bytes.
        # Insert before deleting so even a rejected insertion preserves the selection.
        try:
            _require(edit.insert_text(original.end, text, len(text.encode())))
            count = original.count + len(text)
            replaced = original.end - original.start
            expanded = self._verify(original.end, count, text, allow_expanded=replaced > 0)
            if replaced:
                _require(edit.delete_text(original.start, original.end))
                if self._verify(original.start, count - replaced, text, allow_expanded=expanded):
                    # Collapse only a verified selection of the newly inserted draft.
                    pos = original.start + len(text)
                    _require(self._api.Text.set_caret_offset(self._editor.field, pos))
                    _require(self._read() == _Position(pos, pos, pos, count - replaced, original.lines))
            return 'inserted'
        except Exception:
            # A timed-out D-Bus call can still take effect. Never resend or roll back.
            return 'uncertain'


def capture(*, expected_pid=None):
    """Bind to the current editor. The standalone probe restricts discovery to its own child."""
    try:
        api, desktop = _connect()
    except Exception:
        return None, 'manual'
    try:
        return Destination(api, desktop, expected_pid), ''
    except _Protected:
        return None, 'protected'
    except Exception:
        return None, 'unsupported'
