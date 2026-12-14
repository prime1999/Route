"use client";

import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { prefersReducedMotion } from "./use-in-view";

type Source = { name: string; kind: string; live: boolean; mark: string };

const SOURCES: Source[] = [
  { name: "Devpost", kind: "Hackathons", live: true, mark: "D" },
  { name: "Remote OK", kind: "Remote jobs", live: true, mark: "R" },
  { name: "Grants.gov", kind: "Federal grants", live: true, mark: "G" },
  { name: "LinkedIn", kind: "Jobs", live: false, mark: "L" },
  { name: "DoraHacks", kind: "Hackathons", live: false, mark: "D" },
  { name: "Opportunity Desk", kind: "Scholarships", live: false, mark: "O" },
];

type Result = { title: string; meta: string; mark: string };

// Examples of what an agent gets back. They are illustrations, not a live feed.
const RESULTS: Result[] = [
  { title: "Open Agentic Web Challenge", meta: "Hackathon · Devpost · Deadline Jan 11", mark: "H" },
  { title: "Senior TypeScript Engineer", meta: "Job · Remote OK · Remote", mark: "J" },
  { title: "Tribal Colleges and Universities Program", meta: "Grant · Grants.gov · Closes Jan 11", mark: "G" },
  { title: "Climate tech hackathon", meta: "Hackathon · Devpost · Online", mark: "H" },
  { title: "Backend Engineer, fintech", meta: "Job · Remote OK · Worldwide", mark: "J" },
  { title: "STEM education research grant", meta: "Grant · Grants.gov · Open", mark: "G" },
];

// Layout numbers shared by the cards (CSS) and the connecting lines (SVG).
const CARD_HEIGHT = 60;
const CARD_GAP = 14;
const HEIGHT = SOURCES.length * CARD_HEIGHT + (SOURCES.length - 1) * CARD_GAP;
const MID = HEIGHT / 2;
const yAt = (index: number) => CARD_HEIGHT / 2 + index * (CARD_HEIGHT + CARD_GAP);

function LinkIcon() {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </svg>
  );
}

function BookmarkIcon() {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 4h12v17l-6-4-6 4z" />
    </svg>
  );
}

/**
 * Sources on the left feed ROUTE in the middle, and structured results
 * come out on the right. The highlighted result moves down the list.
 */
export default function FlowDiagram() {
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    const timer = window.setInterval(
      () => setActive((current) => (current + 1) % RESULTS.length),
      2400,
    );
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div
      className="fl"
      style={
        {
          "--fl-card": `${CARD_HEIGHT}px`,
          "--fl-gap": `${CARD_GAP}px`,
        } as CSSProperties
      }
    >
      <svg className="fl-lines" viewBox={`0 0 1000 ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
        {SOURCES.map((source, index) => {
          const y = yAt(index);
          const d = `M330 ${y} C 440 ${y}, 420 ${MID}, 500 ${MID}`;
          return (
            <g key={`in-${source.name}`}>
              <path className="fl-th" d={d} />
              {source.live ? (
                <path className="fl-gl" d={d} style={{ animationDelay: `${-index * 0.8}s` }} />
              ) : null}
            </g>
          );
        })}
        {RESULTS.map((_, index) => {
          const y = yAt(index);
          const d = `M500 ${MID} C 580 ${MID}, 560 ${y}, 670 ${y}`;
          return (
            <g key={`out-${index}`}>
              <path className="fl-th" d={d} />
              <path className={`fl-gl${index === active ? " hot" : ""}`} d={d} style={{ animationDelay: `${-index * 0.6}s` }} />
            </g>
          );
        })}
      </svg>

      <div className="fl-col">
        {SOURCES.map((source) => (
          <div className={`fl-card${source.live ? " live" : " soon"}`} key={source.name}>
            <span className="fl-ico">{source.mark}</span>
            <span className="fl-txt">
              <b>{source.name}</b>
              <small>{source.kind}</small>
            </span>
            <span className="fl-pill">
              {source.live ? (
                <>
                  <i /> Live
                </>
              ) : (
                "Soon"
              )}
            </span>
          </div>
        ))}
      </div>

      <div className="fl-core">
        <div className="fl-core-top">
          <span className="fl-core-logo">
            <img src="/route-logo.svg" alt="" width="18" height="18" />
          </span>
          <b>ROUTE</b>
        </div>
        <div className="fl-core-bottom">
          <span>
            <b>Fresh, normalized results</b>
            <small>3 live sources · up to 10 results each</small>
          </span>
          <i className="fl-dot" />
        </div>
      </div>

      <div className="fl-col">
        {RESULTS.map((result, index) => (
          <div className={`fl-card res${index === active ? " active" : ""}`} key={result.title}>
            <span className="fl-ico dim">{result.mark}</span>
            <span className="fl-txt">
              <b>{result.title}</b>
              <small>{result.meta}</small>
            </span>
            <span className="fl-acts" aria-hidden="true">
              <i><LinkIcon /></i>
              <i><BookmarkIcon /></i>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
