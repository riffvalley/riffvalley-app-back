import type { CatalogImportRowStatus } from '../entities/catalog-import-row.entity';
import type { CatalogImportStatus } from '../entities/catalog-import.entity';

export const CATALOG_IMPORT_TRANSITIONS: Record<
  CatalogImportStatus,
  CatalogImportStatus[]
> = {
  draft: ['validating', 'cancelled'],
  validating: ['ready', 'failed', 'cancelled'],
  ready: ['queued', 'cancelled'],
  queued: ['running', 'paused', 'cancelling', 'cancelled', 'failed'],
  running: [
    'paused',
    'cancelling',
    'succeeded',
    'partially_succeeded',
    'failed',
  ],
  paused: ['running', 'cancelling', 'cancelled'],
  cancelling: ['cancelled'],
  cancelled: [],
  succeeded: ['queued'],
  partially_succeeded: ['queued'],
  failed: ['queued'],
};

export const CATALOG_IMPORT_ROW_TRANSITIONS: Record<
  CatalogImportRowStatus,
  CatalogImportRowStatus[]
> = {
  pending: ['processing', 'conflict', 'invalid', 'discarded'],
  processing: [
    'created',
    'unchanged',
    'conflict',
    'invalid',
    'failed',
    'discarded',
  ],
  created: [],
  unchanged: [],
  updated: [],
  conflict: ['pending', 'discarded'],
  invalid: ['pending', 'discarded'],
  failed: ['pending', 'discarded'],
  discarded: [],
};

export const CATALOG_IMPORT_ROW_EXPLICIT_UPDATE_SOURCES: CatalogImportRowStatus[] =
  ['created', 'unchanged', 'conflict'];

export function isCatalogImportTransitionAllowed(
  from: CatalogImportStatus,
  to: CatalogImportStatus,
): boolean {
  return CATALOG_IMPORT_TRANSITIONS[from].includes(to);
}

export function isCatalogImportRowTransitionAllowed(
  from: CatalogImportRowStatus,
  to: CatalogImportRowStatus,
): boolean {
  if (to === 'updated') return false;
  return CATALOG_IMPORT_ROW_TRANSITIONS[from].includes(to);
}

export function assertCatalogImportTransitionAllowed(
  from: CatalogImportStatus,
  to: CatalogImportStatus,
): void {
  if (!isCatalogImportTransitionAllowed(from, to)) {
    throw new Error(`Catalog import transition not allowed: ${from} -> ${to}`);
  }
}

export function assertCatalogImportRowTransitionAllowed(
  from: CatalogImportRowStatus,
  to: CatalogImportRowStatus,
): void {
  if (!isCatalogImportRowTransitionAllowed(from, to)) {
    throw new Error(
      `Catalog import row transition not allowed: ${from} -> ${to}`,
    );
  }
}

export function assertExplicitRowUpdateAllowed(
  from: CatalogImportRowStatus,
): void {
  if (!CATALOG_IMPORT_ROW_EXPLICIT_UPDATE_SOURCES.includes(from)) {
    throw new Error(`Explicit row update not allowed from status: ${from}`);
  }
}
