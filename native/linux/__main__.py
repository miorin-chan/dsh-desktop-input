"""Start the local GTK editor from the platform zipapp."""

import json
import os
import sys


def main():
    # Keep GTK, GStreamer and their child processes off the protocol descriptor.
    output = os.dup(1)
    with open(os.devnull, 'wb') as sink:
        os.dup2(sink.fileno(), 1)

    def unavailable(reason):
        os.write(output, (json.dumps(dict(type='unavailable', reason=reason)) + '\n').encode())
        return 1

    if sys.version_info < (3, 9):
        return unavailable('python')

    try:
        import gi
        gi.require_version('Gtk', '3.0')
        gi.require_version('Gdk', '3.0')
        from gi.repository import Gdk, Gtk
    except (ImportError, ValueError, OSError):
        return unavailable('gtk')

    Gtk.init_check([])
    display = Gdk.Display.get_default()
    backend = display.__gtype__.name if display else ''
    session = {'GdkX11Display': 'x11', 'GdkWaylandDisplay': 'wayland'}.get(backend)
    if not session:
        return unavailable('display')

    try:
        gi.require_version('WebKit2', '4.1')
        from gi.repository import WebKit2
        if (WebKit2.get_major_version(), WebKit2.get_minor_version()) < (2, 46):
            return unavailable('webkitgtk')
    except (ImportError, ValueError, OSError):
        return unavailable('webkitgtk')

    from desktop import Desktop
    with open(sys.argv[1], encoding='utf-8') as source:
        desktop = Desktop(output, session, source.read())
    try:
        Gtk.main()
    finally:
        desktop.close()
        os.close(output)
    return 0


if __name__ == '__main__':
    sys.exit(main())
