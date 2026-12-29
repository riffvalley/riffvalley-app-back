import { createHash } from 'node:crypto';

type CanonicalValue =
  | string
  | number
  | boolean
  | null
  | CanonicalValue[]
  | { [key: string]: CanonicalValue };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function canonicalizeJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

function canonicalizeValue(value: unknown): CanonicalValue {
  if (value === null) return null;
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => canonicalizeValue(entry));
  }
  if (isPlainRecord(value)) {
    const sorted: { [key: string]: CanonicalValue } = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = canonicalizeValue(value[key]);
    }
    return sorted;
  }
  if (value === undefined) {
    throw new Error('Cannot canonicalize undefined values');
  }
  throw new Error(`Cannot canonicalize value of type ${typeof value}`);
}

export function hashCanonicalJson(canonical: string): string {
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function hashImportPayload(
  raw: Record<string, unknown>,
  normalized: Record<string, unknown> | null,
): string {
  return hashCanonicalJson(canonicalizeJson({ normalized, raw }));
}
