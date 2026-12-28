import type { Instrumentation } from 'next';

function extractDigest(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'digest' in error) {
    const digest = (error as { digest?: unknown }).digest;
    return typeof digest === 'string' ? digest : undefined;
  }
  return undefined;
}

export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  const message = error instanceof Error ? error.message : String(error);
  const digest = extractDigest(error);
  const record: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level: 'error',
    message,
    routeType: context.routeType,
    path: request.path,
  };
  if (digest !== undefined) {
    record.digest = digest;
  }
  console.error(JSON.stringify(record));
};
