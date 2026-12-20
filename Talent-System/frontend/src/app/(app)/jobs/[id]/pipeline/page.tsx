"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, notFound } from "next/navigation";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowLeft, GripVertical, Plus, Save, Layers, Trash2 } from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { jobById } from "@/lib/data/jobs";

function SortableStage({ id, index, onRemove }: { id: string; index: number; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-xs ${isDragging ? "opacity-60 shadow-lg" : ""}`}
    >
      <button {...attributes} {...listeners} className="cursor-grab active:cursor-grabbing"><GripVertical className="h-5 w-5 text-muted-foreground" /></button>
      <Badge variant="muted" className="tabular">{index + 1}</Badge>
      <span className="flex-1 font-medium">{id}</span>
      <Button variant="ghost" size="icon-sm" onClick={onRemove} className="text-danger"><Trash2 className="h-4 w-4" /></Button>
    </div>
  );
}

export default function PipelinePage() {
  const { id } = useParams<{ id: string }>();
  const job = jobById(id);
  const [stages, setStages] = React.useState<string[]>(job?.pipeline ?? []);
  if (!job) return notFound();

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (over && active.id !== over.id) {
      setStages((s) => arrayMove(s, s.indexOf(active.id as string), s.indexOf(over.id as string)));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Breadcrumbs items={[{ label: "Jobs", href: "/jobs" }, { label: job.title, href: `/jobs/${job.id}` }, { label: "Pipeline" }]} />
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" asChild><Link href={`/jobs/${job.id}`}><ArrowLeft className="h-4 w-4" /> Back</Link></Button>
          <Button size="sm"><Save className="h-4 w-4" /> Save pipeline</Button>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-card text-primary"><Layers className="h-5 w-5" /></div>
        <div><h1 className="text-2xl font-semibold tracking-tight">Pipeline Configuration</h1><p className="text-sm text-muted-foreground">Drag to reorder the hiring stages for {job.title}</p></div>
      </div>

      <Card className="p-5">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={stages} strategy={verticalListSortingStrategy}>
            <div className="space-y-2.5">
              {stages.map((s, i) => (
                <SortableStage key={s} id={s} index={i} onRemove={() => setStages((st) => st.filter((x) => x !== s))} />
              ))}
            </div>
          </SortableContext>
        </DndContext>
        <Button variant="outline" className="mt-4 w-full border-dashed"><Plus className="h-4 w-4" /> Add stage</Button>
      </Card>
    </div>
  );
}
