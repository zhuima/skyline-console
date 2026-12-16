"""Run the offline JavaScript regression tests and check the assembled bundles."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

base = Path(__file__).resolve().parent
front = base / "console"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--out", type=Path, default=base / "build/console")
console = parser.parse_args().out.resolve()
if not (console / "index.html").is_file():
    sys.exit("Run python3 -B site/build.py first, or specify --out.")
env = dict(os.environ, TZ="Asia/Shanghai")
failures = []


def run(name, cmd, cwd=base):
    print(">>>", name, flush=True)
    if subprocess.run(cmd, env=env, cwd=cwd).returncode:
        failures.append(name)


with tempfile.TemporaryDirectory() as tmp:
    for pat in ("*.js", "*.css"):
        for f in front.glob(pat):
            shutil.copyfile(f, Path(tmp) / f.name)
    for f in sorted((base / "tests").glob("*.cjs")):
        shutil.copyfile(f, Path(tmp) / f.name)
        args = [str(console)] if f.name == "test_skyline_neutron.cjs" else []
        run(f.name, ["node", f.name, *args], cwd=tmp)
for f in sorted(console.glob("*.js")):
    run("JS syntax " + f.name, ["node", "--check", str(f)])
if failures:
    sys.exit("Failed: " + ", ".join(failures))
print("All offline checks passed.")
