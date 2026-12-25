#!/usr/bin/env python3
"""Fill a mounted %kino desk with the app, ready to commit.

  npm run build && python3 scripts/stage-desk.py /path/to/pier/kino

To test with another discovery ship: KINO_DISCOVERY=~bus python3 …
"""
import base64
import hashlib
import json
import os
import re
import shutil
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
if len(sys.argv) != 2:
    sys.exit(__doc__)
target = Path(sys.argv[1])
if target.name != 'kino' or not (target / 'sys.kelvin').is_file():
    sys.exit('Pass a mounted %kino desk.')

version = json.loads((root / 'package.json').read_text())['version']
tile = 'data:image/jpeg;base64,' + base64.b64encode((root / 'scripts' / 'tile.jpg').read_bytes()).decode()
docket = f"""\
:~
  title+'Kino'
  info+'Watch a video together: host one, or join a friend by their name.'
  color+0x1a.1a1a
  image+'{tile}'
  version+[{version.replace('.', ' ')}]
  website+'https://github.com/infosovereignstack/realm'
  license+'MIT'
  site+/apps/kino
==
"""

for old in target.iterdir():
    shutil.rmtree(old) if old.is_dir() else old.unlink()
shutil.copytree(root / 'desk', target, dirs_exist_ok=True)
(target / 'desk.docket-0').write_text(docket)
if os.environ.get('KINO_DISCOVERY'):
    lib = target / 'lib' / 'kino.hoon'
    was = lib.read_text()
    now = re.sub(r'(discovery  )~[a-z-]+', r'\1' + os.environ['KINO_DISCOVERY'], was)
    if now == was:
        sys.exit('No discovery ship in lib/kino.hoon.')
    lib.write_text(now)

# The files are kept for a year by browsers (the agent says so), so the page
# asks for each by what's in it. In Clay the extension is the last folder:
# kino.js is stored as web/kino/js.web-asset.
dist = sorted((root / 'dist').rglob('*'))
stamp = '?v=' + hashlib.sha256(b''.join(f.read_bytes() for f in dist if f.is_file())).hexdigest()[:10]
for source in dist:
    if not source.is_file() or source.name.startswith('.'):
        continue
    place = target / 'web' / source.relative_to(root / 'dist').parent / source.stem / f'{source.suffix[1:]}.web-asset'
    place.parent.mkdir(parents=True, exist_ok=True)
    text = source.read_bytes()
    if source.suffix == '.html':
        text = re.sub(rb'((?:src|href)="/apps/kino/[^"?]+)"', rb'\1' + stamp.encode() + b'"', text)
    elif source.suffix == '.css':
        text = re.sub(rb'(url\([^)?]+\.ttf)', rb'\1' + stamp.encode(), text)
    place.write_bytes(text)
print(f'%kino {version} staged')
