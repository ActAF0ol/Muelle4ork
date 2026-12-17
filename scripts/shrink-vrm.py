"""Rebuild a .vrm (GLB) with its textures scaled down to at most MAX px.
Geometry, materials, bones, expressions and physics are copied byte for byte;
only image data changes. Usage: scripts/shrink-vrm.py in.vrm out.vrm MAX THUMB_MAX"""
import io, json, struct, sys
from PIL import Image

src, dst, MAX, THUMB = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
data = open(src, 'rb').read()
magic, ver, _ = struct.unpack_from('<III', data, 0)
assert magic == 0x46546C67 and ver == 2, 'not a GLB v2 file'
off, chunks = 12, []
while off < len(data):
    ln, typ = struct.unpack_from('<II', data, off)
    chunks.append((typ, data[off + 8:off + 8 + ln])); off += 8 + ln
assert chunks[0][0] == 0x4E4F534A and chunks[1][0] == 0x004E4942 and len(chunks) == 2
j = json.loads(chunks[0][1]); binc = chunks[1][1]
assert len(j['buffers']) == 1 and 'uri' not in j['buffers'][0]

# Which image is the thumbnail (VRM0 meta.texture -> textures[i].source, VRM1 meta.thumbnailImage)
thumb = set()
ext = j.get('extensions', {})
if 'VRM' in ext and ext['VRM'].get('meta', {}).get('texture', -1) >= 0:
    thumb.add(j['textures'][ext['VRM']['meta']['texture']]['source'])
if 'VRMC_vrm' in ext and 'thumbnailImage' in ext['VRMC_vrm'].get('meta', {}):
    thumb.add(ext['VRMC_vrm']['meta']['thumbnailImage'])

def view_bytes(v):
    o = v.get('byteOffset', 0); return binc[o:o + v['byteLength']]

new_bytes = {}
image_views = {}
for i, im in enumerate(j.get('images', [])):
    if 'bufferView' not in im: continue
    bv = im['bufferView']; assert bv not in image_views, 'shared image view'
    image_views[bv] = i
for bv, i in image_views.items():
    raw = view_bytes(j['bufferViews'][bv]); im = Image.open(io.BytesIO(raw)); im.load()
    limit = THUMB if i in thumb else MAX
    if max(im.size) <= limit: continue
    s = limit / max(im.size); size = (max(1, round(im.size[0] * s)), max(1, round(im.size[1] * s)))
    fmt = im.format
    if im.mode == 'P': im = im.convert('RGBA')
    if im.mode in ('RGBA', 'LA'):
        # Each channel on its own (straight alpha), as the app's loader does
        # with premultiplyAlpha "none". Pillow would premultiply and turn the
        # colour under transparent texels black, which darkens cut-out edges.
        im = Image.merge(im.mode, [c.resize(size, Image.LANCZOS) for c in im.split()])
    else:
        im = im.resize(size, Image.LANCZOS)
    out = io.BytesIO()
    if fmt == 'JPEG': im.convert('RGB').save(out, 'JPEG', quality=92)
    else: im.save(out, 'PNG', optimize=True)
    if len(out.getvalue()) < len(raw): new_bytes[bv] = out.getvalue()

# Lay the buffer out again in the original order, 4-byte aligned.
order = sorted(range(len(j['bufferViews'])), key=lambda k: j['bufferViews'][k].get('byteOffset', 0))
blob = bytearray()
for k in order:
    v = j['bufferViews'][k]; b = new_bytes.get(k, view_bytes(v))
    while len(blob) % 4: blob.append(0)
    v['byteOffset'] = len(blob); v['byteLength'] = len(b); blob += b
while len(blob) % 4: blob.append(0)
j['buffers'][0]['byteLength'] = len(blob)
js = json.dumps(j, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
while len(js) % 4: js += b' '
total = 12 + 8 + len(js) + 8 + len(blob)
with open(dst, 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, total))
    f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
    f.write(struct.pack('<II', len(blob), 0x004E4942)); f.write(blob)
print(f'{src.split("/")[-1]}: {len(data)/1e6:.1f} MB -> {total/1e6:.1f} MB ({len(new_bytes)} images scaled)')
