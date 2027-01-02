import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import type { SectionId } from "@/components/settings/use-sections";
import { Card } from "@/components/ui/card";
import { Alert, ReasonList } from "@/components/ui/feedback";
import { Input } from "@/components/ui/field";
import { explain } from "@/lib/labels";

/** One settings panel: what it is for on the left, its controls on the right when there is room. */
export function SettingsSection({
  id,
  title,
  badge,
  description,
  children,
  ...props
}: Omit<ComponentProps<"section">, "title"> & {
  id: SectionId;
  title: string;
  badge?: ReactNode;
  description: ReactNode;
}) {
  return (
    <Card id={id} aria-labelledby={`${id}-title`} {...props}>
      <div className="grid gap-5 p-(--card-padding) @[640px]:grid-cols-[minmax(0,3fr)_minmax(0,5fr)] @[640px]:gap-10">
        <div>
          <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1.5">
            <h2 id={`${id}-title`} className="text-section">
              {title}
            </h2>
            {badge}
          </div>
          <div className="mt-2 space-y-2 text-secondary text-pretty text-muted-foreground">
            {description}
          </div>
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </Card>
  );
}

/** What the last action did. Never include a typed key here. */
export interface Notice {
  tone: "success" | "danger" | "warning";
  title: string;
  /** Server messages. They are shown in plain language. */
  reasons?: string[];
  text?: string;
}

/** Always in the page, so screen readers announce a notice when it appears. */
export function NoticeSlot({
  notice,
  takeFocus = false,
  className = "mt-4",
}: {
  notice: Notice | null;
  /** For a result whose button is gone, so keyboard focus is not lost. */
  takeFocus?: boolean;
  className?: string;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const { reasons } = explain(notice?.reasons ?? []);
  useEffect(() => {
    if (!notice) return;
    // Panels can grow above it at the same moment and push it off the screen.
    slot.current?.scrollIntoView({ block: "nearest" });
    if (takeFocus) slot.current?.focus({ preventScroll: true });
  }, [notice, takeFocus]);
  return (
    <div ref={slot} role="status" tabIndex={-1} className="outline-none">
      {notice && (
        <Alert role="group" tone={notice.tone} title={notice.title} className={className}>
          {(reasons.length > 0 || notice.text) && (
            <div className="space-y-1">
              <ReasonList reasons={reasons} />
              {notice.text && <p>{notice.text}</p>}
            </div>
          )}
        </Alert>
      )}
    </div>
  );
}

/** A separate action at the end of a section: what it does, then its button. */
export function ActionRow({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-divider pt-5">
      <div className="min-w-0 flex-1 basis-44">
        <h3 className="text-body font-medium">{title}</h3>
        <p className="mt-0.5 text-secondary text-pretty text-muted-foreground">{text}</p>
      </div>
      {children}
    </div>
  );
}

/** Browsers and password managers must not fill, save or correct broker keys. */
export function KeyInput(props: ComponentProps<"input">) {
  return (
    <Input
      autoComplete="off"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      data-1p-ignore
      data-bwignore
      data-lpignore="true"
      data-form-type="other"
      {...props}
    />
  );
}
