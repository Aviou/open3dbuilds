import os
import subprocess
import sys
import time
import urllib.request
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def server(component):
    route = Path("src/app/test-local")
    route.mkdir()
    page = route / "page.tsx"
    try:
        page.write_text(component)
        env = dict(os.environ, ENGINEERING_PYTHON=sys.executable)
        with subprocess.Popen(
            ["node_modules/.bin/next", "dev", "-H", "127.0.0.1", "-p", "3190"], env=env
        ) as proc:
            try:
                for _ in range(60):
                    if proc.poll() is not None:
                        raise RuntimeError("Server exited")
                    try:
                        with urllib.request.urlopen(
                            "http://127.0.0.1:3190/test-local", timeout=60
                        ):
                            break
                    except OSError:
                        time.sleep(1)
                else:
                    raise RuntimeError("Server not ready")
                yield
            finally:
                proc.terminate()
    finally:
        page.unlink(missing_ok=True)
        route.rmdir()
        Path(".next/types/app/test-local/page.ts").unlink(missing_ok=True)
        # Regenerate validator.ts too. It retains a dangling import after the
        # fixture page is removed, which otherwise breaks pnpm typecheck.
        subprocess.run(["node_modules/.bin/next", "typegen"], check=True)
