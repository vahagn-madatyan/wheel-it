import os
import re
import pytest
import shutil
import tempfile
from pathlib import Path

# Rich ignores Console(width=...) when TERM=dumb; keep display tests stable.
os.environ.setdefault("COLUMNS", "200")
if os.environ.get("TERM", "") in {"", "dumb"}:
    os.environ["TERM"] = "xterm-256color"

_ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


def strip_ansi(text: str) -> str:
    return _ANSI.sub("", text)


@pytest.fixture
def tmp_config_dir():
    """Creates a temp directory with presets/ subdirectory, yields the path, cleans up after."""
    tmpdir = Path(tempfile.mkdtemp())
    presets_dir = tmpdir / "presets"
    presets_dir.mkdir()
    yield tmpdir
    shutil.rmtree(tmpdir)


@pytest.fixture
def sample_screener_yaml():
    """Returns a valid screener.yaml string content with preset: moderate and one override."""
    return (
        "preset: moderate\n"
        "fundamentals:\n"
        "  market_cap_min: 5000000000\n"
    )
