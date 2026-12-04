import { useQuery } from "@tanstack/react-query";
import { endpoints } from "@/api/endpoints";
import { Thumbnail } from "@/components/thumbnail";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Skeleton } from "@/components/ui/skeleton";
import type { FilterPatch } from "./search";

interface FacetButtonProps {
  label: string;
  /** What a click does, e.g. "Show Alice's videos". */
  title: string;
  /** The filter a click sets: the preview shows what it would list. */
  filter: FilterPatch;
  onClick: () => void;
}

/** A person, collection or resolution on a card or a list row: its own button, which sets
 * that filter and stops the click there, so the video doesn't open. Hovering (or focusing) it
 * previews that filter: how many videos, and the first few. */
export function FacetButton({ label, title, filter, onClick }: FacetButtonProps) {
  return (
    <HoverCard>
      <HoverCardTrigger
        delay={600}
        render={
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClick();
            }}
            className="hover:text-foreground focus-visible:ring-ring/50 rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2"
          />
        }
      >
        {label}
      </HoverCardTrigger>
      <HoverCardContent className="w-64">
        <FacetPreview label={label} title={title} filter={filter} />
      </HoverCardContent>
    </HoverCard>
  );
}

/** Mounted only while the card is open, so a grid of facets asks nothing until hovered. */
function FacetPreview({ label, title, filter }: Omit<FacetButtonProps, "onClick">) {
  const page = useQuery({
    queryKey: ["library", "facet-preview", filter],
    queryFn: () => endpoints.library({ ...filter, view: "all" }),
    staleTime: 60_000,
  });
  const total = page.data?.total;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate font-medium">{label}</span>
        <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
          {total === undefined ? "…" : `${total} ${total === 1 ? "video" : "videos"}`}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {page.data
          ? page.data.videos.slice(0, 3).map((v) => <Thumbnail key={v.path} video={v} still className="w-full" />)
          : Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="aspect-video w-full" />)}
      </div>
      <p className="text-muted-foreground text-xs">Click: {title.charAt(0).toLowerCase() + title.slice(1)}</p>
    </div>
  );
}
