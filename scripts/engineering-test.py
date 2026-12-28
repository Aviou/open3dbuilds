import tempfile
import zipfile
import subprocess
import sys
from pathlib import Path
import cadquery as cq

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    part = root / 'model.step'
    cq.Workplane('XY').box(80,16,6).val().exportStep(str(part))
    with zipfile.ZipFile(root/'job.zip','w') as z:
        z.write(part, part.name)
    subprocess.run([sys.executable, str(Path(__file__).with_name('engineering.py')),
                    str(root/'job.zip'), str(root/'project'), '--study',
                    str(Path(__file__).with_name('axial.json'))], check=True)
