import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";


import { blockKind, blockProblem, blockTitle } from "@/lib/site-builder";
import type { SiteBlock } from "@/lib/site-blocks";
import { cn } from "@/lib/utils";
import { AlertTriangle, ChevronDown, ChevronUp, Eye, EyeOff, GripVertical } from "lucide-react";

import { BLOCK_ICONS } from "./block-icons";



function Row({
  block,
  selected,
  onSelect,
  onToggleHidden,
  touch,
  onUp,
  onDown,
}: {
  block: SiteBlock;
  selected: boolean;
  onSelect: () => void;
  onToggleHidden: () => void;
  /** Phone layout: bigger targets, the eye always visible, and up/down arrows. */
  touch?: boolean;
  onUp?: () => void;
  onDown?: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: block.id });
  const Icon = BLOCK_ICONS[block.type];
  const problem = blockProblem(block);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group flex items-center gap-1.5 rounded-lg border bg-card px-1.5 text-sm",
        touch ? "py-2" : "py-1.5",
        selected ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30",
        isDragging && "z-10 shadow-lg opacity-90",
        block.hidden && "opacity-60",
      )}
    >
      <button type="button" className={cn("cursor-grab touch-none rounded text-muted-foreground hover:bg-secondary active:cursor-grabbing", touch ? "p-2" : "p-1")} aria-label={`Drag to move ${blockTitle(block)}`} {...attributes} {...listeners}>
        <GripVertical className="h-4 w-4" />
      </button>
      <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={onSelect}>
        <Icon className="h-4 w-4 flex-none text-muted-foreground" />
        <span className="min-w-0">
          <span className="block truncate font-medium text-foreground">{blockTitle(block)}</span>
          <span className="block truncate text-[11px] text-muted-foreground">{blockKind(block)}</span>
        </span>
      </button>
      {problem ? <AlertTriangle className="h-4 w-4 flex-none text-amber-500" aria-label={problem} /> : null}
      <button type="button" className={cn("rounded text-muted-foreground hover:bg-secondary", touch ? "p-2" : "p-1")} onClick={onToggleHidden} aria-label={block.hidden ? `Show ${blockTitle(block)}` : `Hide ${blockTitle(block)}`}>
        {block.hidden ? <EyeOff className="h-4 w-4" /> : <Eye className={cn("h-4 w-4", !touch && "opacity-0 group-hover:opacity-100 focus:opacity-100")} />}
      </button>
      {touch ? (
        <span className="flex flex-col">
          <button type="button" className="rounded px-1.5 py-0.5 text-muted-foreground disabled:opacity-30" disabled={!onUp} onClick={onUp} aria-label={`Move ${blockTitle(block)} up`}>
            <ChevronUp className="h-4 w-4" />
          </button>
          <button type="button" className="rounded px-1.5 py-0.5 text-muted-foreground disabled:opacity-30" disabled={!onDown} onClick={onDown} aria-label={`Move ${blockTitle(block)} down`}>
            <ChevronDown className="h-4 w-4" />
          </button>
        </span>
      ) : null}
    </li>
  );
}

export function BlockList({
  blocks,
  selectedId,
  onSelect,
  onMove,
  onToggleHidden,
  touch = false,
}: {
  blocks: SiteBlock[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onMove: (from: number, to: number) => void;
  onToggleHidden: (id: string) => void;
  /** Phone layout (see Row). Dragging starts after a short press, so a swipe still scrolls. */
  touch?: boolean;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: touch ? { delay: 150, tolerance: 8 } : { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = blocks.findIndex((b) => b.id === e.active.id);
    const to = blocks.findIndex((b) => b.id === e.over!.id);
    if (from !== -1 && to !== -1) onMove(from, to);
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
        <ol className="space-y-1.5">
          {blocks.map((b, i) => (
            <Row
              key={b.id}
              block={b}
              selected={b.id === selectedId}
              onSelect={() => onSelect(b.id)}
              onToggleHidden={() => onToggleHidden(b.id)}
              touch={touch}
              onUp={i > 0 ? () => onMove(i, i - 1) : undefined}
              onDown={i < blocks.length - 1 ? () => onMove(i, i + 1) : undefined}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}
