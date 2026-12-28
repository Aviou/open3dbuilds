"""Local bridge for browser exports. Only execute trusted projects."""
import argparse
import json
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / 'vendor/cadquery/skills/open3dbuilds/scripts/engine.py'


def run(*args):
    subprocess.run([sys.executable, str(ENGINE), *args], check=True)


def main():
    if not ENGINE.exists():
        sys.exit('Run git submodule update --init first')
    if sys.argv[1:2] == ['engine']:
        run(*sys.argv[2:])
        return
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('source', type=Path)
    p.add_argument('project', type=Path)
    p.add_argument('--study', type=Path, help='JSON keyword arguments for d.stress including key')
    p.add_argument('--printer')
    a = p.parse_args()
    dest = a.project.resolve()
    study = json.loads(a.study.read_text()) if a.study else None
    if study is not None and (not isinstance(study, dict) or 'key' not in study):
        p.error('study requires a part key')
    if dest.exists():
        p.error('Choose a new project directory')
    if a.source.suffix.lower() == '.zip':
        with zipfile.ZipFile(a.source) as z:
            if z.namelist() != ['model.step'] or z.getinfo('model.step').file_size > 256*1024**2:
                p.error('Expected an Engineering ZIP with one model.step up to 256 MiB')
            data = z.read('model.step')
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / 'model.step'
            src.write_bytes(data)
            run('init', dest, '--from-file', src)
    else:
        run('init', dest, '--from-file', a.source.resolve())
    if study is not None:
        with (dest / 'design.py').open('a') as f:
            f.write('\n    d.stress(**json.loads(' + repr(json.dumps(study, allow_nan=False)) + '))\n')
    run('build', dest, *(['--printer', a.printer] if a.printer else []))
    run('verify', dest)


if __name__ == '__main__':
    main()
