"""The nightly download must reject a Cricsheet people.csv that is an error page or a stub."""
import os
import subprocess
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "validate_people_csv.sh"
WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "nightly.yml"


def _run(path: Path, minimum: str | None = None):
    env = os.environ.copy()
    if minimum is not None:
        env["PEOPLE_MIN_ROWS"] = minimum
    return subprocess.run(["bash", str(SCRIPT), str(path)], capture_output=True, text=True, env=env)


def _csv(path: Path, rows: int, header: str = "identifier,name"):
    lines = [header] + [f"p{i},Player {i}" for i in range(rows)]
    path.write_text("\n".join(lines) + "\n")


def test_rejects_an_html_error_page(tmp_path):
    bad = tmp_path / "people.csv"
    bad.write_text("<html>temporarily unavailable</html>\n" * 30)
    got = _run(bad, "1")
    assert got.returncode != 0
    assert "not the registry" in got.stderr


def test_rejects_a_header_without_enough_rows(tmp_path):
    short = tmp_path / "people.csv"
    _csv(short, 12)
    assert "10000" in SCRIPT.read_text()
    assert _run(short).returncode != 0
    assert _run(short, "12").returncode == 0


def test_workflow_caches_people_csv_with_the_zip_and_treats_either_fallback_as_stale():
    text = WORKFLOW.read_text()
    assert "validate_people_csv.sh" in text
    assert "curl -fsSL --retry 3 --retry-delay 5 --connect-timeout 30 --max-time 900" in text
    assert "cricsheet-good/people.csv" in text
    assert "hashFiles('cricsheet-good/all_json.zip', 'cricsheet-good/people.csv')" in text
    # Saved only after the audit step, and only when a fresh file was kept.
    assert text.index("name: Data audit") < text.index("name: Save the last good Cricsheet files")
    assert "steps.cricsheet.outputs.updated == 'true'" in text
    # Either file from cache makes the run stale. The gate reads an echo, not the issue step.
    assert 'needs.build.outputs.source == \'cache\'' in text
    assert "Mark a stale Cricsheet download" in text
    assert 'not in (None, "skipped")' in text
    assert "pcached * 9 / 10" in text
    assert text.count("issues: write") == 1
    assert "nightly-issue.test.cjs" in text
    assert "needs.gate.result == 'cancelled'" in text
