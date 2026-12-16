"""Assemble the bare metal console without changing the upstream static tree."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys

SITE = Path(__file__).resolve().parent
STOCK = SITE.parent / "skyline_console/static"


def digest(path):
    data = path.read_bytes()
    if path.suffix == ".gz":
        data = gzip.decompress(data)
    return hashlib.sha256(data).hexdigest()


def build(out, assets):
    if out.exists() or out.is_symlink():
        raise SystemExit("Choose a new output directory.")
    if out.resolve().is_relative_to(STOCK) or out.resolve().is_relative_to(SITE / "console"):
        raise SystemExit("Output must be outside input directories.")
    expected = json.loads((SITE / "console-stock.json").read_bytes())
    actual = {f.relative_to(STOCK).as_posix(): digest(f) for f in STOCK.rglob("*") if f.is_file()}
    if expected != actual:
        raise SystemExit("Unexpected upstream static assets. Check the release and adapter.")
    out.mkdir(mode=0o700, parents=True)
    shutil.copytree(STOCK, out, dirs_exist_ok=True)
    subprocess.run(
        [
            sys.executable,
            "-IB",
            "-X",
            "utf8",
            str(assets / "adapt-console.py"),
            str(STOCK),
            str(out),
        ],
        check=True,
    )
    for f in out.glob("*.gz"):
        if gzip.decompress(f.read_bytes()) != f.with_suffix("").read_bytes():
            raise ValueError(f"Gzip mismatch in {f.name}")
    for name in ("baremetal-events.js", "baremetal-dashboard.css", "index.html"):
        if not (out / name).is_file():
            raise FileNotFoundError(name)
    print("Built console", out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=SITE / "build/console")
    parser.add_argument(
        "--assets",
        type=Path,
        default=SITE / "console",
        help="Trusted local adapter sources rendered by the paired API build",
    )
    args = parser.parse_args()
    build(args.out.absolute(), args.assets.resolve())
