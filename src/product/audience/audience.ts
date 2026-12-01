/** Public and internal visibility domains for Suggestions and VersionItems. */
export enum Audience {
  PUBLIC = 'public',
  INTERNAL = 'internal',
}

/** Returns whether a runtime value is one of the supported audience values. */
export function isAudience(value: unknown): value is Audience {
  return value === Audience.PUBLIC || value === Audience.INTERNAL;
}

/**
 * Interprets an absent historical value as public, while keeping unknown values
 * unclassified so callers cannot accidentally expose them as public.
 */
export function resolveAudience(value: unknown): Audience | null {
  if (value === null || value === undefined) {
    return Audience.PUBLIC;
  }

  return isAudience(value) ? value : null;
}

/** Reports and items may only be associated when both classifications match. */
export function haveCompatibleAudiences(
  source: unknown,
  target: unknown,
): boolean {
  return isAudience(source) && isAudience(target) && source === target;
}
