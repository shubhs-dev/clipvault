import type { ReactNode } from "react";
import type { Video } from "@/api/models";
import { Hint } from "@/components/hint";
import { Thumbnail } from "@/components/thumbnail";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { videoMeta } from "./helpers";
import { FacetButton as Facet } from "./facet-button";
import { RESOLUTIONS, type FilterPatch } from "./search";
import { VideoMenu } from "./video-menu";

interface VideoCardProps {
  video: Video;
  onOpen: (video: Video) => void;
  /** Present when the card can be ticked (to merge or trash several). */
  selected?: boolean;
  onSelect?: (video: Video, selected: boolean) => void;
  /** Present where the filters apply: each person, the collection and the resolution become
   * buttons that set that filter (replacing its value) instead of opening the video. */
  onFacet?: (patch: FilterPatch) => void;
  /** Something over the thumbnail's corner, e.g. "Part 2 of 3". */
  badge?: ReactNode;
}

/**
 * One video in a grid: thumbnail (with its filmstrip), name, people, collection and facts.
 * A click anywhere on the card opens the video; its button (thumbnail and name) is what the
 * keyboard reaches, and its click bubbles to the card's. Facets stop their clicks; the
 * selection checkbox sits beside the card, not inside it. Right-click (long press) opens
 * `VideoMenu`.
 */
export function VideoCard({
  video: v,
  onOpen,
  selected,
  onSelect,
  onFacet,
  badge,
}: VideoCardProps) {
  const name = v.complete ? v.title : v.filename;
  const meta = videoMeta(v);
  const resolutionFacet =
    onFacet && (RESOLUTIONS as readonly string[]).includes(v.resolution);
  return (
    <VideoMenu video={v} onOpen={onOpen} selected={selected} onSelect={onSelect} onFacet={onFacet}>
      <li className="relative h-full">
        {/* Mouse clicks on the facts open the video too; the keyboard has the button. */}
        <div
          onClick={() => onOpen(v)}
          className={cn(
            "bg-card hover:bg-muted/50 has-focus-visible:ring-ring/50 flex h-full w-full cursor-pointer flex-col gap-0.5 rounded-lg border p-2 has-focus-visible:ring-3",
            selected && "border-primary ring-primary/40 ring-2",
          )}
        >
          <Hint label={v.filename} delay={500}>
            <button
              type="button"
              className="flex flex-col gap-2 text-left outline-none"
            >
              <Thumbnail video={v} className="w-full" />
              <span className="line-clamp-2 min-h-[2lh] text-sm leading-snug font-medium break-words">
                {name}
              </span>
            </button>
          </Hint>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            {v.people.length > 0 && (
              <span className="text-muted-foreground truncate text-xs">
                {onFacet
                  ? v.people.map((person, i) => (
                      <span key={person}>
                        {i > 0 && ", "}
                        <Facet
                          label={person}
                          title={`Show ${person}'s videos`}
                          filter={{ person }}
                          onClick={() => onFacet({ person })}
                        />
                      </span>
                    ))
                  : v.people.join(", ")}
              </span>
            )}
            {v.collection && (
              <span className="truncate text-xs">
                {onFacet ? (
                  <Facet
                    label={v.collection}
                    title={`Show the ${v.collection} collection`}
                    filter={{ collection: v.collection }}
                    onClick={() => onFacet({ collection: v.collection })}
                  />
                ) : (
                  v.collection
                )}
              </span>
            )}
            <span className="text-muted-foreground mt-auto flex flex-wrap gap-x-1.5 pt-0.5 text-xs tabular-nums">
              {meta.map((bit, i) =>
                resolutionFacet && i === 0 && bit === v.resolution ? (
                  <Facet
                    key={i}
                    label={bit}
                    title={`Show ${bit} videos`}
                    filter={{ resolution: v.resolution }}
                    onClick={() => onFacet({ resolution: v.resolution })}
                  />
                ) : (
                  <span key={i}>{bit}</span>
                ),
              )}
            </span>
          </div>
        </div>
        {onSelect && v.id != null && (
          <Checkbox
            checked={selected ?? false}
            onCheckedChange={(checked) => onSelect(v, checked)}
            aria-label={`Select ${v.filename}`}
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
    </VideoMenu>
  );
}
