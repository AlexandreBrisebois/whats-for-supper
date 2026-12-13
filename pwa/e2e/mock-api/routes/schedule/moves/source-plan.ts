export function normalizeSourceNonCooking(plan: any) {
  if (plan == null) return { ok: true as const, value: null };
  const kind = plan?.kind;
  if (kind !== 'order_in' && kind !== 'eating_out' && kind !== 'custom')
    return { ok: false as const };
  const raw = plan?.customLabel;
  if (raw != null && typeof raw !== 'string') return { ok: false as const };
  const trimmed = typeof raw === 'string' ? raw.trim() : null;
  if (kind === 'custom' && !trimmed) return { ok: false as const };
  if (trimmed && [...trimmed].length > 80) return { ok: false as const };
  return { ok: true as const, value: { kind, customLabel: trimmed || null } };
}
