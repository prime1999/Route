/**
 * Live progress for a chat request.
 *
 * While the assistant works, the chat API streams small events (thinking,
 * calling a tool, the tool responded, analyzing the response). This module
 * holds the event types and the logic that turns those events into the
 * list of steps the page shows. It is plain TypeScript, so the server and
 * the browser can both import it.
 */

export type ToolStatus = "running" | "complete" | "error";

export type ChatEvent =
  | {
      type: "phase";
      phase: "thinking" | "analyzing";
      /** A short line saying what is happening. */
      detail?: string;
    }
  | {
      type: "tool";
      /** Ties the start and the end of one tool call together. */
      id: string;
      name: string;
      status: ToolStatus;
      label: string;
      detail?: string;
      durationMs?: number;
    }
  | ({ type: "result" } & Record<string, unknown>)
  | { type: "error"; error: string; status: number };

export type ProgressStep = {
  id: string;
  kind: "thinking" | "tool" | "analyzing";
  label: string;
  detail?: string;
  status: ToolStatus;
  startedAt: number;
  durationMs?: number;
};

const PHASE_LABELS = {
  thinking: "Thinking",
  analyzing: "Analyzing the response",
} as const;

/** Mark every running step as complete (optionally leaving tool calls running). */
function finishRunning(
  steps: ProgressStep[],
  now: number,
  skipTools: boolean,
): ProgressStep[] {
  return steps.map((step) =>
    step.status === "running" && !(skipTools && step.kind === "tool")
      ? {
          ...step,
          status: "complete" as const,
          durationMs: step.durationMs ?? now - step.startedAt,
        }
      : step,
  );
}

/**
 * Apply one streamed event to the list of progress steps and return the
 * new list. The input list is never changed.
 */
export function applyChatEvent(
  steps: ProgressStep[],
  event: ChatEvent,
  now: number,
): ProgressStep[] {
  if (event.type === "phase") {
    const last = steps[steps.length - 1];

    // The same phase twice in a row only refreshes its detail line.
    if (last && last.kind === event.phase && last.status === "running") {
      return event.detail && event.detail !== last.detail
        ? [...steps.slice(0, -1), { ...last, detail: event.detail }]
        : steps;
    }

    return [
      ...finishRunning(steps, now, true),
      {
        id: `${event.phase}-${steps.length}`,
        kind: event.phase,
        label: PHASE_LABELS[event.phase],
        detail: event.detail,
        status: "running",
        startedAt: now,
      },
    ];
  }

  if (event.type === "tool") {
    const index = steps.findIndex(
      (step) => step.kind === "tool" && step.id === event.id,
    );

    if (index >= 0) {
      const existing = steps[index];
      const updated: ProgressStep = {
        ...existing,
        label: event.label,
        detail: event.detail ?? existing.detail,
        status: event.status,
        durationMs:
          event.status === "running"
            ? undefined
            : (event.durationMs ?? now - existing.startedAt),
      };
      return steps.map((step, i) => (i === index ? updated : step));
    }

    return [
      ...finishRunning(steps, now, true),
      {
        id: event.id,
        kind: "tool",
        label: event.label,
        detail: event.detail,
        status: event.status,
        startedAt: now,
        durationMs: event.status === "running" ? undefined : event.durationMs,
      },
    ];
  }

  // The final answer or an error: nothing is running any more.
  return finishRunning(steps, now, false);
}

/** "Calling search_opportunities" */
export function toolStartLabel(name: string): string {
  return `Calling ${name}`;
}

/** "search_opportunities responded" or "search_opportunities failed" */
export function toolDoneLabel(name: string, failed: boolean): string {
  return failed ? `${name} failed` : `${name} responded`;
}

function shorten(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
}

function nonEmptyText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * A short line describing what a tool was asked, for example
 * `keyword: AI · type: hackathon`. Only fields that help a person follow
 * along are shown.
 */
export function describeToolArguments(
  name: string,
  args: unknown,
): string | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;

  const input = args as Record<string, unknown>;
  const parts: string[] = [];

  const keyword = nonEmptyText(input.keyword) ?? nonEmptyText(input.query);
  if (keyword) parts.push(`keyword: ${shorten(keyword, 40)}`);

  const type = nonEmptyText(input.type);
  if (type) parts.push(`type: ${type}`);

  const location = nonEmptyText(input.location);
  if (location) parts.push(`location: ${shorten(location, 30)}`);

  if (typeof input.limit === "number") parts.push(`limit: ${input.limit}`);

  const url = nonEmptyText(input.url);
  if (url) {
    try {
      const parsed = new URL(url);
      parts.push(shorten(`${parsed.hostname}${parsed.pathname}`, 56));
    } catch {
      parts.push(shorten(url, 56));
    }
  }

  void name;
  return parts.length ? parts.join(" · ") : undefined;
}

/** "0.8s", "12s", "1m 05s". Empty when there is no time. */
export function formatElapsed(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 10_000) return `${(Math.round(ms / 100) / 10).toFixed(1)}s`;

  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;

  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}
