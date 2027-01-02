export function ChartTooltip({
  title,
  rows,
}: {
  title: string;
  rows: Array<[label: string, value: string, tone?: string]>;
}) {
  return (
    <div className="num rounded-control border border-divider bg-raised px-3 py-2 text-secondary shadow-overlay">
      <div className="font-medium text-foreground">{title}</div>
      {rows.map(([label, value, tone]) => (
        <div key={label} className="mt-1 flex justify-between gap-4 text-muted-foreground">
          <span>{label}</span>
          <span className={tone ?? "font-medium text-foreground"}>{value}</span>
        </div>
      ))}
    </div>
  );
}
