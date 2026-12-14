/**
 * Read a newline-delimited JSON stream and call `onEvent` for each line.
 *
 * Network chunks do not line up with lines, so a line can arrive in
 * pieces (even in the middle of a character). The reader buffers until a
 * full line is available. A line that is not valid JSON is skipped
 * instead of ending the stream.
 */
export async function readNdjson(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: unknown) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  function flushLine(line: string) {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      onEvent(JSON.parse(trimmed));
    } catch {
      // Ignore a malformed line.
    }
  }

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      flushLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
  }

  buffer += decoder.decode();
  flushLine(buffer);
}
