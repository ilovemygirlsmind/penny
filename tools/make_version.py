#!/usr/bin/env python3
"""Writes version.json: the app version plus a SHA-256 of every file the page
serves. The desktop app compares this with its own copy (from the Dropbox
updates folder or GitHub) to decide what to download. Run after every change."""
import hashlib, json, pathlib, re

root = pathlib.Path(__file__).resolve().parent.parent
html = (root / 'index.html').read_text(encoding='utf-8')
version = re.search(r"const APP_VERSION = '([0-9.]+)'", html).group(1)
shell = int(re.search(r'const SHELL = (\d+);', (root / 'desktop' / 'main.js').read_text(encoding='utf-8')).group(1))
files = {}
for p in [root / 'index.html', *sorted((root / 'vendor').rglob('*'))]:
    if p.is_file():
        files[p.relative_to(root).as_posix()] = hashlib.sha256(p.read_bytes()).hexdigest()
(root / 'version.json').write_text(json.dumps({'version': version, 'shell': shell, 'files': files}, indent=1) + '\n', encoding='utf-8')
print(version, 'shell', shell, len(files), 'files')
