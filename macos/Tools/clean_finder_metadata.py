"""Normalize the synthetic HFS+ icon coordinates added by makehybrid.
Only for the local premaster in this build, before conversion to UDZO.
The app's data and signatures are unchanged.
"""
from pathlib import Path
import struct
import sys
import unicodedata

raw, app = map(Path, sys.argv[1:])
data = bytearray(raw.read_bytes())
if data[512:514] != b'PM' or data[1024:1026] != b'PM':
    raise SystemExit("Unexpected partition map")
start = struct.unpack_from(">I",data,1032)[0]*512
vh = start+1024
if data[vh:vh+2] not in (b'H+', b'HX'):
    raise SystemExit("Expected HFS+")
size = struct.unpack_from(">I", data, vh+40)[0]
extents = []
for index in range(8):
    first,count = struct.unpack_from(">II",data,vh+288+index*8)
    if count:
        extents.append((start + size*first, start + size*(first+count)))

def normalize(source, parent):
    name = unicodedata.normalize("NFD",source.name).encode("utf-16-be")
    key = struct.pack(">HIH",6+len(name),parent,len(name)//2)+name
    matches = []
    for begin,end in extents:
        pos = data.find(key,begin,end)
        while pos >= 0:
            offset = pos + len(key)
            kind = struct.unpack_from(">H", data, offset)[0]
            if kind == (1 if source.is_dir() else 2):
                matches.append(offset)
            pos = data.find(key,offset,end)
    if len(matches) != 1:
        raise SystemExit("Unexpected HFS catalog entry for "+str(source))
    offset = matches[0]
    cnid = struct.unpack_from(">I",data,offset+8)[0]
    info = data[offset+48:offset+80]
    if info == bytes(10)+b'\xff'*4+bytes(18):
        data[offset+58:offset+62] = bytes(4)
    elif info != bytes(32):
        raise SystemExit("Unexpected Finder metadata on "+str(source))
    if source.is_dir():
        for child in source.iterdir():
            normalize(child,cnid)

normalize(app,2)
raw.write_bytes(data)
