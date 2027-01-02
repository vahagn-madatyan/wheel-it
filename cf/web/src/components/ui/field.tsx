import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const control = [
  "w-full rounded-control border border-input bg-card text-foreground",
  // 16px everywhere: iOS zooms the page when a focused field is smaller.
  "text-base leading-6 placeholder:text-muted-foreground",
  "transition-[border-color] duration-140 hover:border-foreground",
  "focus-visible:border-primary focus-visible:outline-2 focus-visible:-outline-offset-1",
  "aria-invalid:border-loss disabled:bg-subtle disabled:text-muted-foreground",
].join(" ");

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(control, "h-11 px-3", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(control, "min-h-24 resize-y px-3 py-2.5", className)} {...props} />;
}

export function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return <select className={cn(control, "h-11 px-3", className)} {...props} />;
}

interface FieldControl {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}

/** A visible label, optional hint and error, wired to the control by id. */
export function Field({
  label,
  hint,
  error,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  className?: string;
  children: (control: FieldControl) => ReactNode;
}) {
  const id = useId();
  const described = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean);
  return (
    <div className={cn("min-w-0", className)}>
      <label htmlFor={id} className="mb-1.5 block text-secondary font-medium">
        {label}
      </label>
      {children({
        id,
        ...(described.length > 0 ? { "aria-describedby": described.join(" ") } : {}),
        ...(error ? { "aria-invalid": true as const } : {}),
      })}
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-secondary text-pretty text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-secondary font-medium text-loss">
          {error}
        </p>
      )}
    </div>
  );
}
