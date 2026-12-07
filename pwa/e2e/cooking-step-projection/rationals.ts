export function rational(q: any): { n: bigint; d: bigint } | null {
  if (!q || ![q.n, q.d].every((x) => typeof x === 'string' && /^(0|[1-9][0-9]{0,37})$/.test(x)))
    return null;
  const n = BigInt(q.n),
    d = BigInt(q.d);
  if (d === 0n) return null;
  let a = n,
    b = d;
  while (b) {
    const r = a % b;
    a = b;
    b = r;
  }
  return a === 1n ? { n, d } : null;
}

export function normalized(n: bigint, d: bigint) {
  if (n < 0n || d <= 0n) return null;
  let a = n,
    b = d;
  while (b) {
    const r = a % b;
    a = b;
    b = r;
  }
  n /= a;
  d /= a;
  return n.toString().length <= 38 && d.toString().length <= 38
    ? { n: String(n), d: String(d) }
    : null;
}

export function addScalar(a: any, b: any) {
  const x = rational(a),
    y = rational(b);
  return x && y ? normalized(x.n * y.d + y.n * x.d, x.d * y.d) : null;
}

export function fractionAmount(row: any, binding: any) {
  const f = rational(binding.payload?.fraction);
  if (!f || f.n > f.d || !['scalar', 'range'].includes(row?.amount?.kind)) return null;
  const multiply = (q: any) => {
    const value = rational(q);
    if (!value) return null;
    let n = value.n * f.n,
      d = value.d * f.d,
      a = n,
      b = d;
    while (b) {
      const r = a % b;
      a = b;
      b = r;
    }
    n /= a;
    d /= a;
    return n.toString().length <= 38 && d.toString().length <= 38
      ? { n: String(n), d: String(d) }
      : null;
  };
  if (row.amount.kind === 'scalar') {
    const value = multiply(row.amount.value);
    return value ? { kind: 'scalar', value } : null;
  }
  const min = multiply(row.amount.min),
    max = multiply(row.amount.max);
  if (!min || !max || BigInt(min.n) * BigInt(max.d) > BigInt(max.n) * BigInt(min.d)) return null;
  return { kind: 'range', min, max };
}

export function originalUse(row: any, binding: any) {
  return binding.role === 'whole'
    ? row.amount
    : binding.role === 'fraction'
      ? fractionAmount(row, binding)
      : binding.payload.amount;
}

export function remainingAmount(row: any, fractions: any, absolutes: any) {
  const f = rational(fractions),
    a = rational(absolutes);
  if (!f || !a || f.n > f.d) return null;
  const subtract = (raw: any) => {
    const q = rational(raw);
    return q ? normalized(q.n * (f.d - f.n) * a.d - a.n * q.d * f.d, q.d * f.d * a.d) : null;
  };
  if (row.amount?.kind === 'scalar') {
    const value = subtract(row.amount.value);
    return value ? { kind: 'scalar', value } : null;
  }
  if (row.amount?.kind !== 'range') return null;
  const min = subtract(row.amount.min),
    max = subtract(row.amount.max);
  return min && max && BigInt(min.n) * BigInt(max.d) <= BigInt(max.n) * BigInt(min.d)
    ? { kind: 'range', min, max }
    : null;
}
