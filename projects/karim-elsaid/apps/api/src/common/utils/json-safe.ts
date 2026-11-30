/**
 * Converts values that `JSON.stringify` cannot represent into stable JSON-safe values.
 * Prisma returns `bigint` for money columns, and the API exposes those as strings so no
 * precision is lost in JavaScript clients.
 */
export function toJsonSafe(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Buffer.isBuffer(value)) {
    return value.toString('base64');
  }

  if (Array.isArray(value)) {
    return value.map((item) => toJsonSafe(item, seen));
  }

  if (seen.has(value)) {
    return undefined;
  }

  seen.add(value);

  const result: Record<string, unknown> = {};

  for (const [key, item] of Object.entries(value)) {
    const safe = toJsonSafe(item, seen);

    if (safe !== undefined) {
      result[key] = safe;
    }
  }

  return result;
}
