import { Loading, Skeleton } from "@/components/ui/feedback";
import { cn } from "@/lib/utils";

export function PositionsSkeleton() {
  return (
    <Loading label="Loading positions" className="grid gap-6 lg:gap-8">
      <div className="panel grid grid-cols-6 gap-y-6 px-(--card-padding) py-3.5 lg:grid-cols-5">
        {[0, 1, 2, 3, 4].map((cell) => (
          <div
            key={cell}
            className={cn("space-y-2 lg:col-span-1", cell < 3 ? "col-span-2" : "col-span-3")}
          >
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-6 w-24" />
          </div>
        ))}
      </div>
      <div className="panel">
        <div className="p-(--card-padding) min-[1360px]:pb-14">
          <Skeleton className="h-6 w-28" />
          <Skeleton className="mt-2 h-4 w-3/4" />
        </div>
        <div className="divide-y divide-divider border-t border-divider">
          {[0, 1, 2, 3].map((row) => (
            <div key={row}>
              <ItemSkeleton />
              <LineSkeleton />
            </div>
          ))}
        </div>
      </div>
    </Loading>
  );
}

/** Matches one stock in `PositionsList`. */
function ItemSkeleton() {
  return (
    <div className="space-y-4 px-(--card-padding) py-4 min-[1360px]:hidden">
      <div className="flex items-center gap-3">
        <Skeleton className="size-9 rounded-control" />
        <Skeleton className="h-5 w-14" />
        <Skeleton className="ml-auto h-6 w-24 md:ml-0" />
      </div>
      <div className="flex justify-between md:pl-12">
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-5 w-16" />
      </div>
      <Skeleton className="h-11 rounded-control md:hidden" />
    </div>
  );
}

/** Matches one line in `PositionsTable`. */
function LineSkeleton() {
  return (
    <div className="hidden h-14 grid-cols-[1fr_1.4fr_1fr_1fr_1fr_1.4fr_auto] items-center gap-6 px-(--card-padding) min-[1360px]:grid">
      <div className="flex items-center gap-3">
        <Skeleton className="size-9 rounded-control" />
        <Skeleton className="h-4 w-12" />
      </div>
      <Skeleton className="h-6 w-28" />
      <Skeleton className="h-4 w-20" />
      <Skeleton className="h-4 w-16 justify-self-end" />
      <Skeleton className="h-4 w-16 justify-self-end" />
      <Skeleton className="h-4 w-32 justify-self-center" />
      <Skeleton className="h-11 w-41 rounded-control" />
    </div>
  );
}
