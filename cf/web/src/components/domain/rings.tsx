import { clock } from "@/lib/format";
import { cn } from "@/lib/utils";

function Ring({
  fraction,
  size,
  width,
  className,
}: {
  fraction: number;
  size: number;
  width: number;
  className?: string;
}) {
  const radius = (size - width) / 2;
  const length = 2 * Math.PI * radius;
  const value = Math.min(1, Math.max(0, fraction));
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      fill="none"
      className="-rotate-90"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        strokeWidth={width}
        className="stroke-divider"
      />
      {value > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={width}
          strokeLinecap="round"
          strokeDasharray={`${length * value} ${length}`}
          className={className}
        />
      )}
    </svg>
  );
}

/** A 0–100 score, or a dash when it could not be computed. */
export function ScoreRing({
  score,
  label = "Wheel score",
  className,
}: {
  score: number | null | undefined;
  label?: string;
  className?: string;
}) {
  const known = typeof score === "number" && Number.isFinite(score);
  return (
    <span
      role="img"
      aria-label={known ? `${label}: ${Math.round(score)} out of 100` : `${label}: unavailable`}
      className={cn("relative inline-flex size-14 shrink-0 items-center justify-center", className)}
    >
      <Ring fraction={known ? score / 100 : 0} size={56} width={5} className="stroke-data" />
      <span aria-hidden className="num absolute text-body font-semibold">
        {known ? Math.round(score) : "—"}
      </span>
    </span>
  );
}

const WARN_MS = 2 * 60_000;

/** Time left on an approval. Turns amber under two minutes and says so in words. */
export function CountdownRing({
  expiresAt,
  createdAt,
  now,
  className,
  ...props
}: {
  expiresAt: number;
  createdAt: number | null;
  now: number;
  className?: string;
  "data-testid"?: string;
}) {
  const known = Number.isFinite(expiresAt);
  const left = known ? Math.max(0, expiresAt - now) : 0;
  const total =
    createdAt && expiresAt > createdAt ? expiresAt - createdAt : Math.max(left, 15 * 60_000);
  const expired = known && left === 0;
  const urgent = left > 0 && left < WARN_MS;
  const caption = !known ? "Expiry unknown" : expired ? "Expired" : urgent ? "Expires soon" : "to decide";
  return (
    <div className={cn("flex shrink-0 flex-col items-center gap-1", className)} {...props}>
      <span className="relative inline-flex size-16 items-center justify-center">
        <Ring
          fraction={known ? left / total : 0}
          size={64}
          width={4}
          className={urgent ? "stroke-warning" : "stroke-data"}
        />
        <span
          role="timer"
          aria-label={known ? `${clock(left)} left` : "Expiry unknown"}
          className={cn(
            "num absolute text-body font-semibold",
            urgent && "text-warning",
            expired && "text-muted-foreground",
          )}
        >
          {known ? clock(left) : "—"}
        </span>
      </span>
      <span
        className={cn(
          "text-caption whitespace-nowrap",
          urgent ? "font-medium text-warning" : "text-muted-foreground",
        )}
      >
        {caption}
      </span>
    </div>
  );
}
