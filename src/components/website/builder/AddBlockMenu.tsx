import { Plus, Sparkles } from "lucide-react";
import { useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { BLOCK_TYPE_LABELS, CUSTOM_BLOCK_TYPES, type CustomBlockType } from "@/lib/site-blocks";
import { SECTION_PRESETS, type SectionPreset, type TemplateContext } from "@/lib/site-templates";
import { cn } from "@/lib/utils";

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
  marquee: "Words that scroll across, like a ticker",
  accordion: "Titles that open to show more",
  beforeafter: "Slide between two photos",
  stats: "Big numbers that count up",
  pricing: "Plans side by side",
  team: "The people behind the work",
  features: "Icons with short points",
  logos: "Certifications, brands, partners",
  map: "A Google map of any place",
  spacer: "Room between blocks",
  form: "Your own questions, sent to Everdoer as a lead",
  posts: "Your newest posts as cards",
  calculator: "Visitors pick options and see a price",
  countdown: "A clock ticking down to a deadline",
};

function TypeGrid({ onPick, onWrite }: { onPick: (type: CustomBlockType) => void; onWrite?: () => void }) {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {onWrite ? (
        <button type="button" className="col-span-2 flex items-center gap-2 rounded-md border border-primary/50 bg-primary/5 p-2.5 text-left hover:bg-primary/10" onClick={onWrite}>
          <Sparkles className="h-4 w-4 flex-none text-primary" />
          <span>
            <span className="block text-sm font-medium text-foreground">Write a block with AI</span>
            <span className="block text-[11px] leading-tight text-muted-foreground">Say what it's about; it drafts the words from your site.</span>
          </span>
        </button>
      ) : null}
      {CUSTOM_BLOCK_TYPES.map((type) => {
        const Icon = BLOCK_ICONS[type];
        return (
          <button key={type} type="button" className="flex flex-col items-start gap-1 rounded-md border border-border p-2.5 text-left hover:border-primary hover:bg-primary/5" onClick={() => onPick(type)}>
            <Icon className="h-4 w-4 text-primary" />
            <span className="text-sm font-medium text-foreground">{BLOCK_TYPE_LABELS[type]}</span>
            <span className="text-[11px] leading-tight text-muted-foreground">{DESCRIPTIONS[type]}</span>
          </button>
        );
      })}
    </div>
  );
}

function PresetGrid({ ctx, onPick }: { ctx: TemplateContext; onPick: (preset: SectionPreset) => void }) {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {SECTION_PRESETS.map((preset) => {
        const Icon = BLOCK_ICONS[preset.type];
        const missing = preset.missing(ctx);
        return (
          <button
            key={preset.id}
            type="button"
            disabled={Boolean(missing)}
            title={missing ?? undefined}
            className="flex flex-col items-start gap-1 rounded-md border border-border p-2.5 text-left hover:border-primary hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-border disabled:hover:bg-transparent"
            onClick={() => onPick(preset)}
          >
            <Icon className="h-4 w-4 text-primary" />
            <span className="text-sm font-medium text-foreground">{preset.label}</span>
            <span className="text-[11px] leading-tight text-muted-foreground">{missing ?? preset.description}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Blocks (empty, by type) or Ready-made (styled and filled from the site); Ready-made only when the builder gives a context. */
function Picker({ onPick, onWrite, ready }: { onPick: (type: CustomBlockType) => void; onWrite?: () => void; ready?: { ctx: TemplateContext; onPick: (preset: SectionPreset) => void } }) {
  const [tab, setTab] = useState<"blocks" | "ready">("blocks");
  if (!ready) return <TypeGrid onPick={onPick} onWrite={onWrite} />;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-1 rounded-md bg-secondary p-1" role="tablist" aria-label="Kind of block">
        {(
          [
            ["blocks", "Blocks"],
            ["ready", "Ready-made"],
          ] as const
        ).map(([id, text]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={cn("rounded px-2 py-1 text-xs font-medium", tab === id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")} onClick={() => setTab(id)}>
            {text}
          </button>
        ))}
      </div>
      {tab === "blocks" ? <TypeGrid onPick={onPick} onWrite={onWrite} /> : <PresetGrid ctx={ready.ctx} onPick={ready.onPick} />}
      {tab === "ready" ? <p className="px-1 text-[11px] leading-tight text-muted-foreground">Styled and filled in from your site. Change anything after.</p> : null}
    </div>
  );
}

/** "Add block": a popover beside the list, or (phone layout, `sheet`) a sheet from the bottom. */
export function AddBlockMenu({
  onAdd,
  onWrite,
  ready,
  disabled,
  label = "Add block",
  sheet = false,
}: {
  onAdd: (type: CustomBlockType) => void;
  /** Ready-made blocks: what they're filled from, and adding one. */
  ready?: { ctx: TemplateContext; onPick: (preset: SectionPreset) => void };
  /** Open the "write a block with AI" dialog (absent = no AI entry). */
  onWrite?: () => void;
  disabled?: boolean;
  label?: string;
  sheet?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const pick = (type: CustomBlockType) => {
    onAdd(type);
    setOpen(false);
  };
  const readyPick = ready
    ? {
        ctx: ready.ctx,
        onPick: (preset: SectionPreset) => {
          ready.onPick(preset);
          setOpen(false);
        },
      }
    : undefined;
  const write = onWrite
    ? () => {
        setOpen(false);
        onWrite();
      }
    : undefined;
  const trigger = (
    <button type="button" disabled={disabled} className={`inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-primary/60 px-3 text-sm font-medium text-primary hover:bg-primary/5 disabled:opacity-50 ${sheet ? "py-3" : "py-2"}`}>
      <Plus className="h-4 w-4" /> {label}
    </button>
  );
  if (sheet) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-2xl px-3 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-5">
          <SheetTitle className="mb-3 text-base">Add a block</SheetTitle>
          <Picker onPick={pick} onWrite={write} ready={readyPick} />
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" side="right" className="max-h-[80vh] w-[340px] overflow-y-auto p-2">
        <Picker onPick={pick} onWrite={write} ready={readyPick} />
      </PopoverContent>
    </Popover>
  );
}
