"""Global and per-account kill switches."""

import pytest

from core.kill_switch import KillSwitchRegistry, KillSwitchTripped


def test_global_kill_switch_blocks_any_account():
    switches = KillSwitchRegistry()
    switches.trip_global("ops halt")
    with pytest.raises(KillSwitchTripped, match="Global"):
        switches.assert_clear("acct-a")


def test_account_kill_switch_is_isolated():
    switches = KillSwitchRegistry()
    switches.trip_account("acct-a", "daily loss")
    switches.assert_clear("acct-b")
    with pytest.raises(KillSwitchTripped, match="acct-a"):
        switches.assert_clear("acct-a")
