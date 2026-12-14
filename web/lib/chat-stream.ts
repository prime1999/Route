import type { ChatEvent } from "./chat-progress";

/**
 * An error with a message that is safe to show and an HTTP-style status
 * code. The status is sent in the stream's error event, because once a
 * stream has started the response status can no longer change.
 */
export class ChatError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = "ChatError";
    this.status = status;
  }
}

export type ChatEmit = (event: ChatEvent) => void;

export type ChatRun = (
  emit: ChatEmit,
  isCancelled: () => boolean,
) => Promise<Record<string, unknown>>;

/**
 * Run a chat request and stream its progress as newline-delimited JSON
 * (one event per line).
 *
 * `run` calls `emit` while it works and resolves with the final answer,
 * which is sent as the last event: `{ type: "result", ... }`. If it
 * throws, the last event is `{ type: "error", ... }` instead.
 *
 * If the browser disconnects, `isCancelled()` turns true so the work can
 * stop early.
 */
export function streamChat(
  run: ChatRun,
  friendlyError: (error: unknown) => { message: string; status: number },
): Response {
  const encoder = new TextEncoder();
  let cancelled = false;

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit: ChatEmit = (event) => {
        if (cancelled) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          // The browser went away; stop sending.
          cancelled = true;
        }
      };

      try {
        const payload = await run(emit, () => cancelled);
        emit({ type: "result", ...payload });
      } catch (error) {
        if (error instanceof ChatError) {
          emit({ type: "error", error: error.message, status: error.status });
        } else {
          console.error("ROUTE chat request failed:", error);
          const { message, status } = friendlyError(error);
          emit({ type: "error", error: message, status });
        }
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed by the browser.
        }
      }
    },
    cancel() {
      cancelled = true;
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      // Ask proxies not to hold the stream back.
      "X-Accel-Buffering": "no",
    },
  });
}
