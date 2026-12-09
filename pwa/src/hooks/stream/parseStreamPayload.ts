export function parseStreamPayload<T>(event: MessageEvent): T | null {
  try {
    return JSON.parse(event.data) as T;
  } catch (err) {
    console.error('[SSE] Failed to parse event payload:', err);
    return null;
  }
}
