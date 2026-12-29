"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

export interface SegmentedItem<T extends string> {
  key: T;
  label: string;
  /** A small count after the label. */
  count?: number | null;
}

/**
 * A row of tabs with one selection, whose marker slides from the old choice to the new one
 * so the change is seen as a move, not a swap. Arrow keys move along the row; Tab leaves it.
 * It wraps onto more lines on a narrow screen, and the marker follows.
 */
export function Segmented<T extends string>({
  items,
  value,
  onChange,
  label,
  className,
}: {
  items: readonly SegmentedItem<T>[];
  value: T;
  onChange: (key: T) => void;
  /** Names the row for screen readers. */
  label: string;
  className?: string;
}) {
  const listRef = React.useRef<HTMLDivElement>(null);
  const [marker, setMarker] = React.useState<{ x: number; y: number; w: number; h: number } | null>(
    null,
  );

  // Measured, not computed: a label's width depends on its count and the loaded font.
  React.useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const tab = list.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!tab) return;
      setMarker((prev) => {
        const next = {
          x: tab.offsetLeft,
          y: tab.offsetTop,
          w: tab.offsetWidth,
          h: tab.offsetHeight,
        };
        return prev &&
          prev.x === next.x &&
          prev.y === next.y &&
          prev.w === next.w &&
          prev.h === next.h
          ? prev
          : next;
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    for (const child of list.children) observer.observe(child);
    return () => observer.disconnect();
  }, [value, items]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const index = items.findIndex((item) => item.key === value);
    const next =
      event.key === "Home"
        ? items[0]
        : event.key === "End"
          ? items[items.length - 1]
          : step !== 0
            ? items[(index + step + items.length) % items.length]
            : undefined;
    if (!next) return;
    event.preventDefault();
    onChange(next.key);
    listRef.current?.querySelector<HTMLElement>(`[data-key="${next.key}"]`)?.focus();
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn("relative flex flex-wrap gap-0.5 rounded-[0.6875rem] bg-muted p-[3px]", className)}
    >
      {marker && (
        <span
          aria-hidden="true"
          className="absolute left-0 top-0 rounded-sm bg-thumb shadow-thumb transition-[transform,width,height] duration-500 ease-spring"
          style={{
            transform: `translate(${marker.x}px, ${marker.y}px)`,
            width: marker.w,
            height: marker.h,
          }}
        />
      )}
      {items.map((item) => {
        const selected = item.key === value;
        return (
          <button
            key={item.key}
            type="button"
            role="tab"
            data-key={item.key}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.key)}
            className={cn(
              "relative z-10 inline-flex h-8 items-center gap-1.5 rounded-sm px-3 text-[0.8125rem] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
            {item.count != null && (
              // Full ink on the marker, which is a lighter surface than the track in the dark.
              <span className={cn("num text-xs", selected ? "text-foreground/80" : "text-muted-foreground")}>
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
