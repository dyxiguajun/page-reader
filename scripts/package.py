"""Package an allowlisted, loadable source tree; never include local caches."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import json

root = Path(__file__).resolve().parent.parent
version = json.loads((root / 'manifest.json').read_text())['version']
output = root / 'dist' / f'page-reader-{version}.zip'
output.parent.mkdir(exist_ok=True)
files = [root / name for name in ('manifest.json', 'LICENSE', 'README.md', 'package.json', 'package-lock.json', 'playwright.config.js', '.gitignore')]
for directory in ('src', 'tests', 'scripts', 'docs'):
    files.extend(file for file in sorted((root / directory).rglob('*')) if '__pycache__' not in file.parts and file.name != '.DS_Store')
with ZipFile(output, 'w', ZIP_DEFLATED) as archive:
    for file in files:
        if file.is_file():
            archive.write(file, Path('page-reader') / file.relative_to(root))
print(output)
