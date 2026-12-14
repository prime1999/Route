"use client";

import { useEffect, useState } from "react";
import { AGENT_FINAL_FRAME, agentFrame } from "./landing-motion";
import type { AgentFrame } from "./landing-motion";
import { prefersReducedMotion, useInView } from "./use-in-view";

const SIDEBAR = ["New chat", "Search", "Library", "Plugins", "Ask ROUTE", "Explore"];

// Illustrations of what an agent shows after calling ROUTE.
const CARDS = [
  { title: "Open Agentic Web Challenge", meta: "Hackathon · Devpost · Deadline Jan 11" },
  { title: "Tribal Colleges and Universities Program", meta: "Grant · Grants.gov · Closes Jan 11" },
  { title: "Climate tech hackathon", meta: "Hackathon · Devpost · Online" },
];

function Spinner() {
  return <span className="ag-spin" />;
}

function Tick() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5l4.5 4.5L19 7" />
    </svg>
  );
}

/**
 * A mock of an AI agent app. When it scrolls into view, a question is
 * typed and the agent works through the same steps ROUTE's demo shows:
 * thinking, calling a tool, the tool responding, then analyzing.
 */
export default function AgentWindow() {
  const [ref, inView] = useInView<HTMLDivElement>(0.25);
  // Before it scrolls into view (and without JavaScript) it shows the finished state.
  const [frame, setFrame] = useState<AgentFrame>(AGENT_FINAL_FRAME);

  useEffect(() => {
    if (!inView || prefersReducedMotion()) return;
    const start = performance.now();
    setFrame(agentFrame(0));
    const timer = window.setInterval(
      () => setFrame(agentFrame(performance.now() - start)),
      90,
    );
    return () => window.clearInterval(timer);
  }, [inView]);

  const { stage, typed, cards } = frame;

  return (
    <div className="ag-win" ref={ref} aria-hidden="true">
      <div className="ag-bar">
        <i style={{ background: "#ff5f57" }} />
        <i style={{ background: "#febc2e" }} />
        <i style={{ background: "#28c840" }} />
        <span>Your agent</span>
      </div>
      <div className="ag-body">
        <aside className="ag-side">
          <b>Agent</b>
          {SIDEBAR.map((item) => (
            <span className={item === "Ask ROUTE" ? "on" : ""} key={item}>
              <u />
              {item}
            </span>
          ))}
          <em>Recents</em>
          <span className="on recent">AI hackathons and grants</span>
          <s />
          <s />
          <s />
        </aside>

        <div className="ag-main">
          <div className="ag-user">
            {typed}
            {stage === 0 ? <i className="ag-caret" /> : null}
          </div>

          {stage >= 1 ? (
            <ol className="ag-steps">
              <li>
                {stage > 1 ? <Tick /> : <Spinner />}
                <span>
                  <b>Thinking</b>
                  <small>Reading your message</small>
                </span>
              </li>
              {stage >= 2 ? (
                <li>
                  {stage >= 3 ? <Tick /> : <Spinner />}
                  <span>
                    <b>{stage >= 3 ? "search_opportunities responded" : "Calling search_opportunities"}</b>
                    <small>{stage >= 3 ? "14 results from 3 sources" : "keyword: AI · type: all"}</small>
                  </span>
                </li>
              ) : null}
              {stage >= 4 ? (
                <li>
                  {stage >= 5 ? <Tick /> : <Spinner />}
                  <span>
                    <b>Analyzing the response</b>
                    <small>Reading what the tool returned</small>
                  </span>
                </li>
              ) : null}
            </ol>
          ) : null}

          {stage >= 5 ? (
            <div className="ag-cards">
              {CARDS.slice(0, cards).map((card) => (
                <div className="ag-card" key={card.title}>
                  <b>{card.title}</b>
                  <small>{card.meta}</small>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
