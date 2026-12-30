"""Package an allowlisted, loadable extension; never include local caches."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json

root = Path(__file__).resolve().parent.parent
version = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))['version']
output = root / 'dist' / f'page-reader-{version}.zip'
output.parent.mkdir(exist_ok=True)
files = [root / name for name in ('manifest.json', 'LICENSE', 'README.md')]
files.extend(file for file in sorted((root / 'src').rglob('*'))
             if file.name == 'LICENSE' or file.suffix in {'.js', '.css', '.svg', '.json', '.html'})
with ZipFile(output, 'w') as archive:
    for file in files:
        if file.is_file():
            entry = ZipInfo((Path('page-reader') / file.relative_to(root)).as_posix())
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        archive.writestr(entry, file.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
print(output)
