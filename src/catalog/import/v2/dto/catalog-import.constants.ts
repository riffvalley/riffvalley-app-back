export const CATALOG_IMPORT_SOURCE_VALUES = ['manual', 'excel', 'api'] as const;

export type CatalogImportSource = (typeof CATALOG_IMPORT_SOURCE_VALUES)[number];

export const CATALOG_IMPORT_MAX_ROWS_PER_REQUEST = 200;
