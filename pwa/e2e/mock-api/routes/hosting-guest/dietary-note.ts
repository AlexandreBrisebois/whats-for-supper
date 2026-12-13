export function parseDietaryNote(
  raw: unknown
): { ok: true; note: string | null } | { ok: false; code: string; message: string } {
  if (raw != null && typeof raw !== 'string') {
    return {
      ok: false,
      code: 'INVALID_DIETARY_RESTRICTIONS',
      message: 'Dietary restrictions must be a string.',
    };
  }
  const note = typeof raw === 'string' ? raw.trim() || null : null;
  if (note && [...note].length > 200) {
    return {
      ok: false,
      code: 'DIETARY_TOO_LONG',
      message: 'Keep dietary restrictions under 200 characters.',
    };
  }
  return { ok: true, note };
}
