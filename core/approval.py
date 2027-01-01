"""Human approval for paper-beta orders.

Every order needs manual approval by default. Approvals expire after
15 minutes or at market close, whichever comes first. Auto-approve-within-
limits exists but is off by default.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Optional

from config.risk import DEFAULT_RISK_CONFIG, RiskConfig
from core.market_hours import approval_expires_at, to_ny


class ApprovalError(RuntimeError):
    """Raised when an approval cannot be granted."""


@dataclass
class Approval:
    approval_id: str
    user_id: str
    account_id: str
    client_order_id: str
    created_at: datetime
    expires_at: datetime
    status: str = "pending"
    decided_at: Optional[datetime] = None
    auto_approved: bool = False


class ApprovalStore:
    def __init__(self, config: RiskConfig | None = None) -> None:
        self.config = config or DEFAULT_RISK_CONFIG
        self._approvals: dict[str, Approval] = {}

    def create(
        self,
        *,
        user_id: str,
        account_id: str,
        client_order_id: str,
        now: Optional[datetime] = None,
    ) -> Approval:
        created = now or datetime.now(timezone.utc)
        ttl = timedelta(seconds=self.config.approval_ttl_seconds)
        approval = Approval(
            approval_id=str(uuid.uuid4()),
            user_id=user_id,
            account_id=account_id,
            client_order_id=client_order_id,
            created_at=created,
            expires_at=approval_expires_at(created, ttl),
        )
        if approval.expires_at <= to_ny(created):
            approval.status = "expired"
        self._approvals[approval.approval_id] = approval
        return approval

    def get(self, approval_id: str) -> Optional[Approval]:
        return self._approvals.get(approval_id)

    def list_for_user(self, user_id: str) -> list[Approval]:
        return [a for a in self._approvals.values() if a.user_id == user_id]

    def refresh(self, approval: Approval, now: Optional[datetime] = None) -> Approval:
        current = now or datetime.now(timezone.utc)
        if approval.status == "pending" and to_ny(current) >= to_ny(approval.expires_at):
            approval.status = "expired"
        return approval

    def approve(
        self,
        approval_id: str,
        *,
        user_id: str,
        now: Optional[datetime] = None,
    ) -> Approval:
        approval = self._require_owned(approval_id, user_id)
        self.refresh(approval, now=now)
        if approval.status == "expired":
            raise ApprovalError("approval expired")
        if approval.status != "pending":
            raise ApprovalError(f"approval is {approval.status}")
        approval.status = "approved"
        approval.decided_at = now or datetime.now(timezone.utc)
        return approval

    def reject(
        self,
        approval_id: str,
        *,
        user_id: str,
        now: Optional[datetime] = None,
    ) -> Approval:
        approval = self._require_owned(approval_id, user_id)
        self.refresh(approval, now=now)
        if approval.status != "pending":
            raise ApprovalError(f"approval is {approval.status}")
        approval.status = "rejected"
        approval.decided_at = now or datetime.now(timezone.utc)
        return approval

    def auto_approve(
        self,
        approval: Approval,
        *,
        now: Optional[datetime] = None,
    ) -> Approval:
        if not self.config.auto_approve:
            raise ApprovalError("auto-approve is disabled")
        return self.approve(approval.approval_id, user_id=approval.user_id, now=now)

    def _require_owned(self, approval_id: str, user_id: str) -> Approval:
        approval = self._approvals.get(approval_id)
        if approval is None or approval.user_id != user_id:
            raise ApprovalError("approval not found")
        return approval
