"""No production code path may reach broker order APIs outside the gateway adapter."""

from __future__ import annotations

import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

ORDER_ATTRS = {
    "submit_order",
    "close_position",
    "close_all_positions",
    "market_sell",
    "liquidate_all_positions",
}

# Gateway may call adapter methods. Only the Alpaca adapter may call the SDK.
ALLOWED_ADAPTER_CALL_FILES = {
    ROOT / "core" / "broker" / "alpaca.py",
    ROOT / "core" / "broker" / "fake.py",
    ROOT / "core" / "order_gateway.py",
}

SDK_ORDER_ATTRS = {
    "submit_order",
    "close_position",
    "close_all_positions",
}

SKIP_DIRS = {
    ".venv",
    "venv",
    ".git",
    "apps/web/node_modules",
    "__pycache__",
    ".planning",
    "wheel_it.egg-info",
}


def _iter_python_files():
    for path in ROOT.rglob("*.py"):
        if any(part in SKIP_DIRS or part.startswith(".") for part in path.parts):
            continue
        if "tests" in path.parts:
            continue
        yield path


def test_order_apis_only_called_from_broker_adapters():
    offenders = []
    for path in _iter_python_files():
        tree = ast.parse(path.read_text(), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                attr = node.func.attr
                if attr in {"market_sell", "liquidate_all_positions"}:
                    offenders.append(f"{path.relative_to(ROOT)}:{node.lineno}:{attr}")
                if attr in SDK_ORDER_ATTRS and path not in ALLOWED_ADAPTER_CALL_FILES:
                    offenders.append(f"{path.relative_to(ROOT)}:{node.lineno}:{attr}")
                if attr in SDK_ORDER_ATTRS and path == ROOT / "core" / "order_gateway.py":
                    # Gateway must call the adapter, never a raw trade_client.
                    value = node.func.value
                    if isinstance(value, ast.Attribute) and value.attr == "trade_client":
                        offenders.append(
                            f"{path.relative_to(ROOT)}:{node.lineno}:trade_client.{attr}"
                        )
                    if isinstance(value, ast.Name) and value.id in {
                        "trade_client",
                        "TradingClient",
                    }:
                        offenders.append(
                            f"{path.relative_to(ROOT)}:{node.lineno}:{value.id}.{attr}"
                        )
            if isinstance(node, ast.FunctionDef) and node.name in {
                "market_sell",
                "liquidate_all_positions",
            }:
                offenders.append(
                    f"{path.relative_to(ROOT)}:{node.lineno}:defines {node.name}"
                )
    assert offenders == [], "broker order APIs leaked outside adapters:\n" + "\n".join(
        offenders
    )


def test_run_strategy_does_not_call_broker_order_methods():
    source = (ROOT / "scripts" / "run_strategy.py").read_text()
    assert "market_sell" not in source
    assert "liquidate_all_positions" not in source
    assert "submit_order" not in source
    assert "close_position" not in source
    assert "request_order" in source


def test_private_submit_is_not_called_outside_gateway():
    offenders = []
    for path in _iter_python_files():
        if path == ROOT / "core" / "order_gateway.py":
            continue
        tree = ast.parse(path.read_text(), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                if node.func.attr == "_submit":
                    offenders.append(f"{path.relative_to(ROOT)}:{node.lineno}:_submit")
            if isinstance(node, ast.Attribute) and node.attr == "_submit":
                offenders.append(f"{path.relative_to(ROOT)}:{node.lineno}:_submit")
    assert offenders == [], "OrderGateway._submit leaked outside the gateway:\n" + "\n".join(
        offenders
    )


def test_stdlib_logging_is_not_shadowed():
    import logging

    assert hasattr(logging, "getLogger")
    assert not (ROOT / "logging").exists()
    assert (ROOT / "wheel_logging").is_dir()
