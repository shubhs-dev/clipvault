import { Hint } from "@/components/hint";

/** A person, collection or resolution on a card or a list row: its own button, which sets
 * that filter and stops the click there, so the video doesn't open. */
export function FacetButton({ label, title, onClick }: { label: string; title: string; onClick: () => void }) {
  return (
    <Hint label={title} delay={500}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        className="hover:text-foreground focus-visible:ring-ring/50 rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2"
      >
        {label}
      </button>
    </Hint>
  );
}
