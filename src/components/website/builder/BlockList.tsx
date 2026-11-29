import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";


import { blockKind, blockProblem, blockTitle } from "@/lib/site-builder";
import type { SiteBlock } from "@/lib/site-blocks";
import { cn } from "@/lib/utils";
import { AlertTriangle, Eye, EyeOff, GripVertical } from "lucide-react";

import { BLOCK_ICONS } from "./block-icons";



function Row({ block, selected, onSelect, onToggleHidden }: { block: SiteBlock; selected: boolean; onSelect: () => void; onToggleHidden: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: block.id });
  const Icon = BLOCK_ICONS[block.type];
  const problem = blockProblem(block);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group flex items-center gap-1.5 rounded-lg border bg-card px-1.5 py-1.5 text-sm",
        selected ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30",
        isDragging && "z-10 shadow-lg opacity-90",
        block.hidden && "opacity-60",
      )}
    >
      <button type="button" className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:bg-secondary active:cursor-grabbing" aria-label={`Drag to move ${blockTitle(block)}`} {...attributes} {...listeners}>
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
      <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onToggleHidden} aria-label={block.hidden ? `Show ${blockTitle(block)}` : `Hide ${blockTitle(block)}`}>
        {block.hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4 opacity-0 group-hover:opacity-100 focus:opacity-100" />}
      </button>
    </li>
  );
}

export function BlockList({
  blocks,
  selectedId,
  onSelect,
  onMove,
  onToggleHidden,
}: {
  blocks: SiteBlock[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onMove: (from: number, to: number) => void;
  onToggleHidden: (id: string) => void;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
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
          {blocks.map((b) => (
            <Row key={b.id} block={b} selected={b.id === selectedId} onSelect={() => onSelect(b.id)} onToggleHidden={() => onToggleHidden(b.id)} />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}
