"""Build a deterministic zipapp without writing bytecode or shipping the GTK probe."""

import argparse
import io
from pathlib import Path
from zipfile import ZipFile, ZipInfo


def bundle():
    source = Path(__file__).resolve().parents[1] / 'native' / 'linux'
    output = io.BytesIO()
    with ZipFile(output, 'w') as archive:
        for module in ('__main__', 'desktop', 'host', 'microphone', 'shortcuts', 'target'):
            name = module + '.py'
            data = (source / name).read_bytes()
            compile(data, name, 'exec')
            archive.writestr(ZipInfo(name), data)
    return output.getvalue()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('path', type=Path)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    content = bundle()
    if args.check:
        if content != args.path.read_bytes():
            raise SystemExit('Stale Linux helper. Run pnpm run build.')
    else:
        args.path.write_bytes(content)
