"""Build a version-pinned, deterministic Lambda ZIP. This command uses no AWS credentials."""
import argparse
import hashlib
import json
import platform
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MIB = 1024 * 1024


def build(destination):
    if sys.version_info[:2] != (3, 13) or sys.platform != "linux" or platform.machine() != "x86_64":
        raise SystemExit("Use Python 3.13 on Linux x86_64 to build and import-test this artifact.")
    with tempfile.TemporaryDirectory(prefix="pm25-publisher-") as temporary:
        target = Path(temporary) / "bundle"
        subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "--no-compile",
                        "--no-deps", "--only-binary=:all:", "--platform", "manylinux_2_34_x86_64",
                        "--platform", "manylinux_2_28_x86_64", "--platform", "manylinux_2_17_x86_64",
                        "--platform", "manylinux2014_x86_64", "--target", str(target),
                        "-r", str(ROOT / "requirements-linux-x86_64-py313.txt")], check=True)
        shutil.copyfile(ROOT / "app.py", target / "app.py")
        files = sorted(path for path in target.rglob("*")
                       if path.is_file() and path.relative_to(target).parts[0] != "bin")
        size = sum(path.stat().st_size for path in files)
        if size > 250 * MIB:
            raise SystemExit(f"ZIP requires {size} uncompressed bytes, exceeding Lambda's 250 MiB limit.")
        smoke = subprocess.run(
            [sys.executable, "-I", "-S", "-B", "-c",
             "import json, resource, sys, time; start=time.perf_counter(); "
             "sys.path.insert(0, sys.argv[1]); import app; "
             "from botocore.session import get_session; "
             "assert callable(app.handler); "
             "assert 'IfMatch' in get_session().get_service_model('s3').operation_model('PutObject').input_shape.members; "
             "print(json.dumps({'local_import_ms': round((time.perf_counter()-start)*1000, 1), "
             "'local_import_peak_mib': round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024, 1)}))",
             str(target)], check=True, stdout=subprocess.PIPE, text=True)
        path = Path(temporary) / "publisher.zip"
        with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as bundle:
            for file in files:
                entry = zipfile.ZipInfo(file.relative_to(target).as_posix(), (2020, 1, 1, 0, 0, 0))
                entry.external_attr = 0o644 << 16
                bundle.writestr(entry, file.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, destination)
    with destination.open("rb") as data:
        digest = hashlib.file_digest(data, "sha256").hexdigest()
    return {"zip_bytes": destination.stat().st_size, "uncompressed_bytes": size, "sha256": digest,
            "deployment": "S3" if destination.stat().st_size > 50 * MIB else "ZIP",
            "local_import": "passed", **json.loads(smoke.stdout)}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("zip", type=Path)
    print(json.dumps(build(cli.parse_args().zip)))
