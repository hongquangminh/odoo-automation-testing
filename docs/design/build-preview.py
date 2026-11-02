"""Build the standalone preview using only Python's standard library."""
from pathlib import Path
import base64

root = Path(__file__).resolve().parent
html = (root / 'prototype.html').read_text()
for filename in ('workflow.js', 'upgrades.js', 'experience.js', 'triage.js'):
    html = html.replace(f'<script src="{filename}"></script>', '<script>\n' + (root / filename).read_text() + '\n</script>')
image = base64.b64encode((root / 'evidence-demo.svg').read_bytes()).decode()
html = html.replace('evidence-demo.svg', 'data:image/svg+xml;base64,' + image)
(root / 'prototype-preview.html').write_text(html)
print('Built prototype-preview.html')
