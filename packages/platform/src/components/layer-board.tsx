"use client";

import { useEffect, useRef, useState } from "react";
import { moveItem, orderFromPositions, positionsFor } from "@/lib/layer-order";

interface Props {
  /** The draft's layers, in the order their fields are numbered. */
  layers: string[];
  /** The order to start from, top first. */
  order: string[];
  /** What each module's paths are, to show on its card. */
  paths: Record<string, string[]>;
}

/**
 * The layer order to drag, or to move with buttons from the keyboard, above the editor's number fields. It writes those
 * fields, which are what the form sends, and follows them when someone types a number, so the page works the same with
 * and without scripts: without them this board is not shown at all.
 */
export function LayerBoard({ layers, order: start, paths }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [order, setOrder] = useState(start);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [said, setSaid] = useState("");

  const field = (i: number) => ref.current?.closest("form")?.elements.namedItem(`l${i}.pos`) as HTMLInputElement | null;

  useEffect(() => setMounted(true), []);

  // Typing a number in a field moves the card, once the fields hold each place once.
  useEffect(() => {
    if (!mounted) return;
    const form = ref.current?.closest("form");
    if (!form) return;
    const follow = () => {
      const next = orderFromPositions(layers, layers.map((_, i) => Number(field(i)?.value)));
      if (next) setOrder(next);
    };
    form.addEventListener("input", follow);
    return () => form.removeEventListener("input", follow);
  }, [mounted, layers]);

  const apply = (next: string[], what: string) => {
    setOrder(next);
    positionsFor(layers, next).forEach((p, i) => {
      const f = field(i);
      if (f) f.value = String(p);
    });
    setSaid(what);
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    apply(moveItem(order, from, to), `${order[from]} is now layer ${to + 1} of ${order.length}.`);
  };

  if (!mounted) return null;
  return (
    <div ref={ref} className="board" aria-label="Layer order, top first">
      <p className="muted small">Drag a layer, or use its arrows. The top may import from every layer below it; nothing may import upward.</p>
      <ol className="board-list">
        {order.map((l, i) => (
          <li
            key={l}
            className={`board-item${dragging === i ? " dragging" : ""}${over === i && dragging !== i ? " over" : ""}`}
            draggable
            onDragStart={(e) => {
              setDragging(i);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", l);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(i);
            }}
            onDragLeave={() => setOver((o) => (o === i ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              if (dragging !== null) move(dragging, i);
              setDragging(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
          >
            <span className="board-grip" aria-hidden="true">⋮⋮</span>
            <span className="board-place">{i + 1}</span>
            <span className="board-name">
              <code>{l}</code>
              <span className="muted small">{(paths[l] ?? []).join(", ")}</span>
            </span>
            <span className="board-moves">
              <button type="button" className="secondary" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move ${l} up`}>
                ↑
              </button>
              <button type="button" className="secondary" onClick={() => move(i, i + 1)} disabled={i === order.length - 1} aria-label={`Move ${l} down`}>
                ↓
              </button>
            </span>
          </li>
        ))}
      </ol>
      <p className="visually-hidden" aria-live="polite">{said}</p>
    </div>
  );
}
