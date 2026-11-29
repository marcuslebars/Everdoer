import { Plus } from "lucide-react";
import { useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { BLOCK_TYPE_LABELS, CUSTOM_BLOCK_TYPES, type CustomBlockType } from "@/lib/site-blocks";

import { BLOCK_ICONS } from "./block-icons";

const DESCRIPTIONS: Record<CustomBlockType, string> = {
  text: "A heading and paragraphs",
  image_text: "A picture beside some words",
  gallery: "A grid of photos",
  video: "From YouTube or Vimeo",
  cta: "A big button that stands out",
  testimonials: "Your customers' words",
  buttons: "Links to anywhere",
  contact: "Phone, hours, map, socials",
  embed: "A widget or code from another site",
};

export function AddBlockMenu({ onAdd, disabled, label = "Add block" }: { onAdd: (type: CustomBlockType) => void; disabled?: boolean; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-primary/60 px-3 py-2 text-sm font-medium text-primary hover:bg-primary/5 disabled:opacity-50">
          <Plus className="h-4 w-4" /> {label}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="right" className="w-[340px] p-2">
        <div className="grid grid-cols-2 gap-1.5">
          {CUSTOM_BLOCK_TYPES.map((type) => {
            const Icon = BLOCK_ICONS[type];
            return (
              <button
                key={type}
                type="button"
                className="flex flex-col items-start gap-1 rounded-md border border-border p-2.5 text-left hover:border-primary hover:bg-primary/5"
                onClick={() => {
                  onAdd(type);
                  setOpen(false);
                }}
              >
                <Icon className="h-4 w-4 text-primary" />
                <span className="text-sm font-medium text-foreground">{BLOCK_TYPE_LABELS[type]}</span>
                <span className="text-[11px] leading-tight text-muted-foreground">{DESCRIPTIONS[type]}</span>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
