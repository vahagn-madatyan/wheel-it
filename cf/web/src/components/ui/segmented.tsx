"use client";

import { Tabs as TabsPrimitive, ToggleGroup } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

const track = "flex gap-1 rounded-[12px] bg-subtle p-1";
const item = [
  "inline-flex min-h-11 min-w-11 flex-1 items-center justify-center gap-2 rounded-[9px] border border-transparent px-4",
  "text-body font-medium whitespace-nowrap text-muted-foreground",
  "transition-[background-color,color] duration-140 hover:text-foreground",
  "data-[state=active]:border-input data-[state=active]:bg-card data-[state=active]:text-foreground",
  "data-[state=on]:border-input data-[state=on]:bg-card data-[state=on]:text-foreground",
].join(" ");

/** Segmented tabs: use when the choice swaps the panel below. */
export const Tabs = TabsPrimitive.Root;
export const TabsContent = TabsPrimitive.Content;

export function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List className={cn(track, className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return <TabsPrimitive.Trigger className={cn(item, className)} {...props} />;
}

/** Segmented single choice: use for a setting or filter, such as a date range. */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
  itemClassName,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: ReactNode; testId?: string }>;
  className?: string;
  itemClassName?: string;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      aria-label={label}
      value={value}
      // Radix sends "" when the active item is pressed again; one choice is always required.
      onValueChange={(next) => next && onChange(next as T)}
      className={cn(track, className)}
    >
      {options.map((option) => (
        <ToggleGroup.Item
          key={option.value}
          value={option.value}
          data-testid={option.testId}
          className={cn(item, itemClassName)}
        >
          {option.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
