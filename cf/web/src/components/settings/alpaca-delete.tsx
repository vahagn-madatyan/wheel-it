import { useState } from "react";
import { ActionRow } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import { FailureAlert } from "@/components/ui/feedback";
import { ConfirmDialog } from "@/components/ui/sheet";
import { deleteKeys, refreshAfterKeyChange } from "@/lib/actions";
import { isUnclear } from "@/lib/api";

/** The server deletes everything saved for Alpaca at once. `what` names it. */
export function DeleteAlpacaKeys({
  what,
  onDeleted,
  onUnclear,
}: {
  what: string;
  onDeleted: () => void;
  /** The keys may be gone, but the answer was lost. */
  onUnclear: (error: unknown) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function confirm() {
    setError(null);
    setPending(true);
    try {
      await deleteKeys("alpaca");
    } catch (failure) {
      if (isUnclear(failure)) return finish(() => onUnclear(failure));
      setError(failure);
      setPending(false);
      return;
    }
    await finish(onDeleted);
  }

  /** Reading the keys again can remove this section, so the page reports the result. */
  async function finish(report: () => void) {
    await refreshAfterKeyChange();
    setPending(false);
    setOpen(false);
    report();
  }

  return (
    <ActionRow
      title={`Delete ${what}`}
      text="Screening and orders stop until you save keys again."
    >
      <Button
        variant="danger-outline"
        data-testid="alpaca-delete"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        Delete
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        pending={pending}
        title={`Delete your ${what}?`}
        description="Account values, positions, screening and paper orders stop working until you save keys again."
        confirm={
          <Button
            variant="danger"
            data-testid="alpaca-delete-confirm"
            pending={pending}
            onClick={confirm}
          >
            Delete
          </Button>
        }
      >
        <p className="mt-3 text-body text-pretty text-muted-foreground">
          Orders already working at Alpaca stay open there. Wheel cannot cancel them without keys.
        </p>
        {error !== null && (
          <FailureAlert
            className="mt-4"
            title={`Could not delete your ${what}`}
            error={error}
            hideFix
          />
        )}
      </ConfirmDialog>
    </ActionRow>
  );
}
