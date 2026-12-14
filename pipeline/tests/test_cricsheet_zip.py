"""The nightly download must reject the tiny non-zip Cricsheet has returned with HTTP 200."""
import os
import subprocess
import zipfile
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "validate_cricsheet_zip.sh"


def _run(path: Path, minimum: str | None = None):
    env = os.environ.copy()
    if minimum is not None:
        env["CRICSHEET_MIN_BYTES"] = minimum
    return subprocess.run(["bash", str(SCRIPT), str(path)], capture_output=True, text=True, env=env)


def test_rejects_the_small_non_zip_that_broke_november(tmp_path):
    bad = tmp_path / "all_json.zip"
    bad.write_bytes(b"<html>temporarily unavailable</html>" * 300)  # a few KB, like the 12 KB reply
    got = _run(bad)
    assert got.returncode != 0
    assert "not the archive" in got.stderr


def test_rejects_a_big_file_that_is_not_a_zip(tmp_path):
    bad = tmp_path / "all_json.zip"
    bad.write_bytes(b"not a zip" * 50)
    got = _run(bad, "20")
    assert got.returncode != 0


def test_accepts_a_real_zip_once_it_clears_the_size_floor(tmp_path):
    good = tmp_path / "all_json.zip"
    with zipfile.ZipFile(good, "w") as z:
        z.writestr("1.json", "{}")
    assert _run(good, "20").returncode == 0
    # the default floor is 100 MB; this valid but tiny archive must not pass it
    assert "100000000" in SCRIPT.read_text()
    assert _run(good).returncode != 0
