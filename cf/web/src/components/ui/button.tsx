import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Every size is at least 44px tall, on desktop too. */
export const buttonVariants = cva(
  [
    "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-control border border-transparent px-4",
    "text-body font-semibold whitespace-nowrap select-none",
    "transition-[background-color,border-color,color,scale] duration-140 ease-out active:scale-[0.98] motion-reduce:active:scale-100",
    "disabled:border-divider disabled:bg-subtle disabled:text-muted-foreground disabled:active:scale-100",
    "aria-disabled:cursor-not-allowed aria-disabled:border-divider aria-disabled:bg-subtle aria-disabled:text-muted-foreground aria-disabled:active:scale-100",
    "[&_svg]:size-5 [&_svg]:shrink-0 [&_svg]:stroke-[1.75] lg:[&_svg]:size-[18px]",
  ],
  {
    variants: {
      variant: {
        primary: "bg-primary text-on-primary hover:bg-primary-hover",
        outline: "border-input bg-card text-foreground hover:bg-subtle",
        ghost: "text-foreground hover:bg-subtle",
        link: "text-primary hover:bg-primary-soft",
        "danger-outline": "border-loss bg-card text-loss hover:bg-loss-soft",
        danger: "bg-loss text-on-loss hover:bg-loss-hover",
      },
      size: {
        default: "",
        lg: "min-h-12",
        icon: "w-11 px-0",
      },
    },
    defaultVariants: { variant: "primary", size: "default" },
  },
);

export type ButtonProps = ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    /**
     * Shows a spinner and blocks presses while a request is in flight. The button is not
     * `disabled`, because that would drop keyboard focus.
     */
    pending?: boolean;
  };

export function Button({
  className,
  variant,
  size,
  asChild = false,
  pending = false,
  onClick,
  children,
  ...props
}: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size }), className);
  if (asChild) {
    return (
      <Slot.Root className={classes} onClick={onClick} {...props}>
        {children}
      </Slot.Root>
    );
  }
  return (
    <button
      type="button"
      className={classes}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      // Blocking the default also stops Enter in a field from submitting the form again.
      onClick={(event) => (pending ? event.preventDefault() : onClick?.(event))}
      {...props}
    >
      {pending && <LoaderCircle aria-hidden className="spin animate-spin" />}
      {children}
    </button>
  );
}
