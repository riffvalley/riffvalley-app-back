import {
  assertCatalogImportRowTransitionAllowed,
  assertCatalogImportTransitionAllowed,
  assertExplicitRowUpdateAllowed,
  CATALOG_IMPORT_ROW_EXPLICIT_UPDATE_SOURCES,
  CATALOG_IMPORT_ROW_TRANSITIONS,
  CATALOG_IMPORT_TRANSITIONS,
  isCatalogImportRowTransitionAllowed,
  isCatalogImportTransitionAllowed,
} from '../helpers/catalog-import-transitions';
import type { CatalogImportRowStatus } from '../entities/catalog-import-row.entity';
import type { CatalogImportStatus } from '../entities/catalog-import.entity';
import {
  canonicalizeJson,
  hashCanonicalJson,
  hashImportPayload,
} from '../helpers/canonical-json';

describe('catalog import transitions', () => {
  it('allows the full happy path of an import', () => {
    const path: CatalogImportStatus[] = [
      'draft',
      'validating',
      'ready',
      'queued',
      'running',
      'succeeded',
    ];
    for (const [index, from] of path.slice(0, -1).entries()) {
      const to = path[index + 1];
      if (!from || !to) throw new Error('unreachable');
      expect(isCatalogImportTransitionAllowed(from, to)).toBe(true);
    }
  });

  it('keeps terminal import states closed except retry reopening', () => {
    expect(CATALOG_IMPORT_TRANSITIONS['cancelled']).toEqual([]);
    for (const from of [
      'succeeded',
      'partially_succeeded',
      'failed',
    ] as const) {
      expect(CATALOG_IMPORT_TRANSITIONS[from]).toEqual(['queued']);
      expect(isCatalogImportTransitionAllowed(from, 'running')).toBe(false);
    }
  });

  it('distinguishes pause, cancel and terminal states', () => {
    expect(isCatalogImportTransitionAllowed('running', 'paused')).toBe(true);
    expect(isCatalogImportTransitionAllowed('paused', 'running')).toBe(true);
    expect(isCatalogImportTransitionAllowed('running', 'cancelling')).toBe(
      true,
    );
    expect(isCatalogImportTransitionAllowed('cancelling', 'cancelled')).toBe(
      true,
    );
    expect(isCatalogImportTransitionAllowed('paused', 'succeeded')).toBe(false);
  });

  it('rejects backward and skipped import transitions', () => {
    expect(() =>
      assertCatalogImportTransitionAllowed('ready', 'running'),
    ).toThrow('ready -> running');
    expect(() =>
      assertCatalogImportTransitionAllowed('draft', 'ready'),
    ).toThrow('not allowed');
  });

  it('moves rows through processing exactly once', () => {
    expect(CATALOG_IMPORT_ROW_TRANSITIONS['pending']).toEqual([
      'processing',
      'conflict',
      'invalid',
      'discarded',
    ]);
    for (const outcome of [
      'created',
      'unchanged',
      'conflict',
      'invalid',
      'failed',
    ] as const) {
      expect(isCatalogImportRowTransitionAllowed('processing', outcome)).toBe(
        true,
      );
    }
  });

  it('never reaches updated through the generic transition', () => {
    for (const from of ['pending', 'processing', 'conflict'] as const) {
      expect(isCatalogImportRowTransitionAllowed(from, 'updated')).toBe(false);
    }
    expect(() =>
      assertCatalogImportRowTransitionAllowed(
        'conflict' as CatalogImportRowStatus,
        'updated' as CatalogImportRowStatus,
      ),
    ).toThrow('not allowed');
  });

  it('restricts explicit updates to resolved or matched rows', () => {
    expect(CATALOG_IMPORT_ROW_EXPLICIT_UPDATE_SOURCES).toEqual([
      'created',
      'unchanged',
      'conflict',
    ]);
    expect(() => assertExplicitRowUpdateAllowed('created')).not.toThrow();
    expect(() => assertExplicitRowUpdateAllowed('pending')).toThrow(
      'not allowed',
    );
    expect(() => assertExplicitRowUpdateAllowed('processing')).toThrow(
      'not allowed',
    );
  });

  it('lets validation judge pending rows without a worker round trip', () => {
    expect(isCatalogImportRowTransitionAllowed('pending', 'invalid')).toBe(
      true,
    );
    expect(isCatalogImportRowTransitionAllowed('pending', 'conflict')).toBe(
      true,
    );
    expect(isCatalogImportRowTransitionAllowed('pending', 'created')).toBe(
      false,
    );
    expect(isCatalogImportRowTransitionAllowed('pending', 'unchanged')).toBe(
      false,
    );
    expect(isCatalogImportRowTransitionAllowed('pending', 'updated')).toBe(
      false,
    );
  });

  it('reopens conflicted rows for retry', () => {
    for (const from of ['conflict', 'invalid', 'failed'] as const) {
      expect(isCatalogImportRowTransitionAllowed(from, 'pending')).toBe(true);
    }
    expect(isCatalogImportRowTransitionAllowed('created', 'pending')).toBe(
      false,
    );
  });

  it('pauses queued and running imports', () => {
    expect(isCatalogImportTransitionAllowed('running', 'paused')).toBe(true);
    expect(isCatalogImportTransitionAllowed('queued', 'paused')).toBe(true);
    expect(isCatalogImportTransitionAllowed('paused', 'queued')).toBe(false);
  });

  it('discards open and reviewable rows', () => {
    for (const from of [
      'pending',
      'processing',
      'conflict',
      'invalid',
      'failed',
    ] as const) {
      expect(isCatalogImportRowTransitionAllowed(from, 'discarded')).toBe(true);
    }
    for (const from of [
      'created',
      'unchanged',
      'updated',
      'discarded',
    ] as const) {
      expect(isCatalogImportRowTransitionAllowed(from, 'discarded')).toBe(
        false,
      );
    }
  });
});

describe('canonical json', () => {
  it('orders keys so equal payloads hash equally', () => {
    const first = canonicalizeJson({ b: 1, a: { y: 2, x: 1 } });
    const second = canonicalizeJson({ a: { x: 1, y: 2 }, b: 1 });
    expect(first).toBe(second);
    expect(hashCanonicalJson(first)).toMatch(/^[a-f0-9]{64}$/);
  });

  it('distinguishes normalized payloads in the row hash', () => {
    const raw = { title: 'Show' };
    expect(hashImportPayload(raw, null)).not.toBe(
      hashImportPayload(raw, { title: 'show' }),
    );
    expect(hashImportPayload(raw, null)).toBe(hashImportPayload(raw, null));
  });

  it('rejects non-plain values instead of hashing them silently', () => {
    expect(() => canonicalizeJson(new Date())).toThrow('Cannot canonicalize');
    expect(() => canonicalizeJson({ when: undefined as never })).toThrow(
      'Cannot canonicalize',
    );
  });
});
