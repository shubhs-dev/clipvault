import type { ReactNode } from "react";
import type { Video } from "@/api/models";
import { Thumbnail } from "@/components/thumbnail";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { videoMeta } from "./helpers";

interface VideoCardProps {
  video: Video;
  onOpen: (video: Video) => void;
  /** Present when the card can be ticked for merging by hand. */
  selected?: boolean;
  onSelect?: (video: Video, selected: boolean) => void;
  /** Something over the thumbnail's corner, e.g. "Part 2 of 3". */
  badge?: ReactNode;
}

/**
 * One video in a grid: thumbnail (with its filmstrip), name, collection and facts. The whole
 * card opens the video; the merge checkbox is a sibling of that button, not inside it.
 */
export function VideoCard({
  video: v,
  onOpen,
  selected,
  onSelect,
  badge,
}: VideoCardProps) {
  return (
    <li className="relative h-full">
      <button
        type="button"
        onClick={() => onOpen(v)}
        className={cn(
          "bg-card hover:bg-muted/50 focus-visible:ring-ring/50 flex h-full w-full flex-col gap-2 rounded-lg border p-2 text-left outline-none focus-visible:ring-3",
          selected && "border-primary ring-primary/40 ring-2",
        )}
      >
        <Thumbnail video={v} className="w-full" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            className="line-clamp-2 min-h-[2lh] text-sm leading-snug font-medium break-words"
            title={v.filename}
          >
            {v.complete ? v.title : v.filename}
          </span>
          {v.people.length > 0 && (
            <span className="text-muted-foreground truncate text-xs">
              {v.people.join(", ")}
            </span>
          )}
          {v.collection && <span className="text-xs">{v.collection}</span>}
          <span className="text-muted-foreground mt-auto flex flex-wrap gap-x-1.5 pt-0.5 text-xs tabular-nums">
            {videoMeta(v).map((bit, i) => (
              <span key={i}>{bit}</span>
            ))}
          </span>
        </span>
      </button>
      {onSelect && v.id != null && (
        <Checkbox
          checked={selected ?? false}
          onCheckedChange={(checked) => onSelect(v, checked)}
          aria-label={`Select ${v.filename} to merge`}
          className="bg-background absolute top-3.5 left-3.5 size-5"
        />
      )}
      {(badge || v.status === "review") && (
        <span className="pointer-events-none absolute top-3.5 right-3.5 flex flex-col items-end gap-1">
          {v.status === "review" && (
            <Badge variant="destructive">in review</Badge>
          )}
          {badge}
        </span>
      )}
    </li>
  );
}
