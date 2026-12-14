"use client";

import { useEffect, useState } from "react";
import { slotFor } from "./landing-motion";
import { prefersReducedMotion, useInView } from "./use-in-view";

type Item = { name: string; detail: string; tag: string; mark: string; stale?: boolean };

// Illustrations of what ROUTE reports about each source's data.
const ITEMS: Item[] = [
  { name: "Remote OK", detail: "Updated 3 minutes ago", tag: "Cached", mark: "R" },
  { name: "Devpost", detail: "Updated just now", tag: "Live", mark: "D" },
  { name: "Grants.gov", detail: "Older copy, 40 minutes old", tag: "Stale", mark: "G", stale: true },
  { name: "Remote OK", detail: "Updated 5 minutes ago", tag: "Cached", mark: "R" },
  { name: "Grants.gov", detail: "Updated just now", tag: "Live", mark: "G" },
];

const STEP = 92; // pixels between slots; matches the CSS height

/** A short stack of source cards that scrolls, with the middle one in focus. */
export default function FreshnessStack() {
  const [ref, inView] = useInView<HTMLDivElement>(0.3);
  const [index, setIndex] = useState(1);

  useEffect(() => {
    if (!inView || prefersReducedMotion()) return;
    const timer = window.setInterval(
      () => setIndex((current) => (current + 1) % ITEMS.length),
      2300,
    );
    return () => window.clearInterval(timer);
  }, [inView]);

  return (
    <div className="ft-stack" ref={ref} aria-hidden="true">
      {ITEMS.map((item, position) => {
        const slot = slotFor(position, index, ITEMS.length);
        const hidden = Math.abs(slot) > 1;
        return (
          <div
            className={`ft-item${slot === 0 ? " on" : ""}`}
            key={position}
            style={{
              transform: `translateY(${(slot + 1) * STEP}px)`,
              opacity: hidden ? 0 : slot === 0 ? 1 : 0.42,
            }}
          >
            <span className="ft-mark">{item.mark}</span>
            <span className="ft-body">
              <b>{item.name}</b>
              <small>{item.detail}</small>
            </span>
            <span className={`ft-tag${item.stale ? " stale" : ""}`}>{item.tag}</span>
          </div>
        );
      })}
    </div>
  );
}
