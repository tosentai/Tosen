"""Create a compact icon-view layout for a read-only Tosen volume."""
from pathlib import Path
import plistlib
import struct
import sys


def words(*values):
    return struct.pack(">" + "I" * len(values), *values)


def blob(name, code, value):
    if isinstance(value, dict):
        value = plistlib.dumps(value, fmt=plistlib.FMT_BINARY)
    return (words(len(name)) + name.encode("utf-16-be") + code.encode("ascii")
            + b"blob" + words(len(value)) + value)


def layout():
    window = dict(WindowBounds="{{335, 190}, {432, 188}}", ShowStatusBar=False,
                  ShowToolbar=False, ShowTabView=False, ShowSidebar=False,
                  ContainerShowSidebar=False, ShowPathbar=False)
    icons = dict(viewOptionsVersion=1, backgroundType=0, iconSize=80., textSize=13.,
                 gridSpacing=80., gridOffsetX=0., gridOffsetY=0., scrollPositionX=0.,
                 scrollPositionY=0., arrangeBy="none", labelOnBottom=True,
                 showItemInfo=False, showIconPreview=True)
    entries = [
        blob(".", "bwsp", window),
        blob(".", "icvp", icons),
        words(1) + b"\0.vSrnlong" + words(1),
        words(1) + b"\0.vstltypeicnv",
        blob("Applications", "Iloc", words(313, 81, 0xffffffff, 0xffff0000)),
        blob("Tosen.app", "Iloc", words(119, 81, 0xffffffff, 0xffff0000)),
    ]
    # A single leaf is sufficient for the two icons and the window settings.
    data = bytearray(6148)
    data[:20] = words(1) + b"Bud1" + words(4096, 2048, 4096)
    data[0x44:0x58] = words(2, 0, len(entries), 1, 4096)
    page = words(0, len(entries)) + b"".join(entries)
    if len(page) > 1024:
        raise ValueError("Finder layout no longer fits a single leaf")
    data[0x404:0x404 + len(page)] = page
    data[0x1004:0x1018] = words(3, 0, 0x100b, 0x45, 0x40a)
    toc = words(1) + b"\x04DSDB" + words(1)
    for i in range(32):
        toc += words(1, 1 << i) if 5 <= i < 31 and i not in (6, 10, 12) else words(0)
    data[0x140c:0x140c + len(toc)] = toc
    return data


if __name__ == "__main__":
    Path(sys.argv[1]).write_bytes(layout())
