"use client";

/* Dialog structure adapted from wheel-it-screener `src/components/ui/dialog.tsx` (Apache-2.0). See THIRD_PARTY_NOTICES.md. */
import { X } from "lucide-react";
import { AlertDialog as AlertPrimitive, Dialog as DialogPrimitive } from "radix-ui";
import { useRef, type ComponentProps, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useKeyboardInset } from "@/lib/hooks";
import { cn } from "@/lib/utils";

/**
 * Overlays. All of them rise from the bottom on phones. From 768px, `desktop="side"` docks to
 * the right for reading details and `desktop="center"` is a dialog for decisions. Each one
 * scrolls its own body, clears the iOS keyboard, and leaves the paper banner visible.
 */
export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;

/**
 * Gives focus back to whatever had it before the sheet opened. Radix only does this for its own
 * trigger, and most sheets here are opened by page state. Focus the page has moved is left alone.
 */
function useReturnFocus() {
  const opener = useRef<Element | null>(null);
  return {
    onOpenAutoFocus: () => {
      opener.current = document.activeElement;
    },
    onCloseAutoFocus: (event: Event) => {
      if (document.activeElement !== document.body) return event.preventDefault();
      if (!(opener.current instanceof HTMLElement) || opener.current === document.body) return;
      event.preventDefault();
      opener.current.focus({ preventScroll: true });
    },
  };
}

function Grabber() {
  return (
    <div aria-hidden className="flex justify-center pt-2 md:hidden">
      <div className="h-1 w-9 rounded-full bg-divider" />
    </div>
  );
}

export function SheetContent({
  title,
  description,
  desktop = "side",
  footer,
  children,
  className,
  bodyClassName,
  ...props
}: Omit<ComponentProps<typeof DialogPrimitive.Content>, "title"> & {
  title: ReactNode;
  description?: ReactNode;
  desktop?: "side" | "center";
  footer?: ReactNode;
  bodyClassName?: string;
}) {
  const ref = useKeyboardInset<HTMLDivElement>();
  const focus = useReturnFocus();
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="overlay-scrim" />
      <DialogPrimitive.Content
        ref={ref}
        data-desktop={desktop}
        className={cn("sheet-surface", className)}
        {...(description ? {} : { "aria-describedby": undefined })}
        {...focus}
        {...props}
      >
        <Grabber />
        <div className="flex items-start justify-between gap-3 pt-2 pr-2 pb-3 pl-(--card-padding) md:pt-4 md:pr-4">
          <div className="min-w-0 pt-2.5">
            <DialogPrimitive.Title className="text-section text-balance">
              {title}
            </DialogPrimitive.Title>
            {description && (
              <DialogPrimitive.Description className="mt-1 text-secondary text-pretty text-muted-foreground">
                {description}
              </DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close asChild>
            <Button variant="ghost" size="icon" aria-label="Close">
              <X aria-hidden />
            </Button>
          </DialogPrimitive.Close>
        </div>
        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto overscroll-contain px-(--card-padding)",
            footer ? "pb-4" : "pb-[calc(var(--safe-bottom)+24px)]",
            bodyClassName,
          )}
        >
          {children}
        </div>
        {footer && (
          <div className="border-t border-divider px-(--card-padding) pt-4 pb-[calc(var(--safe-bottom)+16px)]">
            {footer}
          </div>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/** A decision that must be answered. Focus starts on Cancel; clicking outside does nothing. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  confirm,
  cancelLabel = "Cancel",
  pending = false,
  ...props
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description: ReactNode;
  children?: ReactNode;
  /** The confirm button. It is not wrapped in a Close, so the dialog stays up while pending or failed. */
  confirm: ReactNode;
  cancelLabel?: string;
  pending?: boolean;
  "data-testid"?: string;
}) {
  const ref = useKeyboardInset<HTMLDivElement>();
  const focus = useReturnFocus();
  return (
    <AlertPrimitive.Root open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <AlertPrimitive.Portal>
        <AlertPrimitive.Overlay className="overlay-scrim" />
        <AlertPrimitive.Content
          ref={ref}
          data-desktop="center"
          data-testid={props["data-testid"]}
          className="sheet-surface"
          {...focus}
        >
          <Grabber />
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-(--card-padding) pt-4 pb-4 md:pt-6">
            <AlertPrimitive.Title className="text-section text-balance">{title}</AlertPrimitive.Title>
            <AlertPrimitive.Description className="mt-2 text-body text-pretty text-muted-foreground">
              {description}
            </AlertPrimitive.Description>
            {children}
          </div>
          <div className="grid grid-cols-2 gap-3 border-t border-divider px-(--card-padding) pt-4 pb-[calc(var(--safe-bottom)+16px)]">
            <AlertPrimitive.Cancel asChild>
              <Button variant="outline" disabled={pending}>
                {cancelLabel}
              </Button>
            </AlertPrimitive.Cancel>
            {confirm}
          </div>
        </AlertPrimitive.Content>
      </AlertPrimitive.Portal>
    </AlertPrimitive.Root>
  );
}
