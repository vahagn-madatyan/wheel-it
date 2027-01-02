import { STAGE_LABEL, WHEEL_STAGES, type WheelStageId } from "@/lib/wheel";
import { cn } from "@/lib/utils";

/** Quarter arcs, clockwise from the top right: cash, put, shares, call. */
const ARCS = [
  "M13.57 3.14A9 9 0 0 1 20.86 10.43",
  "M20.86 13.57A9 9 0 0 1 13.57 20.86",
  "M10.43 20.86A9 9 0 0 1 3.14 13.57",
  "M3.14 10.43A9 9 0 0 1 10.43 3.14",
];

/** The wheel as four arcs. With a stage, that quarter is lit; without one it is the logo. */
export function WheelGlyph({
  stage,
  className,
}: {
  stage?: WheelStageId | null;
  className?: string;
}) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      strokeLinecap="round"
      className={cn("size-5 shrink-0", className)}
    >
      {ARCS.map((d, index) => {
        const lit = stage === undefined ? index !== 0 : WHEEL_STAGES[index] === stage;
        return (
          <path
            key={d}
            d={d}
            strokeWidth={3}
            className={
              stage === undefined
                ? lit
                  ? "stroke-foreground"
                  : "stroke-data"
                : lit
                  ? "stroke-data"
                  : "stroke-input opacity-45"
            }
          />
        );
      })}
    </svg>
  );
}

/** Where one stock sits in the wheel: the glyph plus the stage name. */
export function WheelStage({
  stage,
  className,
}: {
  stage: WheelStageId | null;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-badge bg-data-soft pr-2 pl-1.5 text-caption font-medium whitespace-nowrap",
        className,
      )}
    >
      <WheelGlyph stage={stage} className="size-4" />
      {stage ? STAGE_LABEL[stage] : "Outside the wheel"}
    </span>
  );
}

/** How many stocks are in each stage after cash. */
export function WheelTrack({
  counts,
  className,
}: {
  counts: Record<Exclude<WheelStageId, "cash">, number>;
  className?: string;
}) {
  const stages = ["put", "shares", "call"] as const;
  return (
    <dl className={cn("grid grid-cols-3 divide-x divide-divider", className)}>
      {stages.map((stage) => (
        <div key={stage} className="min-w-0 px-3 py-3 first:pl-(--card-padding) md:px-4">
          <dt className="flex items-center gap-1.5 text-caption text-muted-foreground">
            <WheelGlyph stage={stage} className="size-4" />
            <span className="truncate">{stage === "call" ? "Call sold" : STAGE_LABEL[stage]}</span>
          </dt>
          <dd className="num mt-1 text-stat">{counts[stage]}</dd>
        </div>
      ))}
    </dl>
  );
}
