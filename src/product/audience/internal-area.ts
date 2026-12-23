/** Stable IDs for the internal development area catalog (VER-00 D-05). */
export enum InternalArea {
  EDITORIAL = 'editorial',
  WIKI = 'wiki',
  EDITORIAL_CALENDAR = 'editorial_calendar',
  IMPORTERS = 'importers',
  ADMINISTRATION = 'administration',
  CATALOG = 'catalog',
  INFRASTRUCTURE = 'infrastructure',
  OTHER = 'other',
}

/** Presentation labels for the stable internal area IDs. */
export const INTERNAL_AREA_LABELS: Record<InternalArea, string> = {
  [InternalArea.EDITORIAL]: 'Editorial',
  [InternalArea.WIKI]: 'Wiki',
  [InternalArea.EDITORIAL_CALENDAR]: 'Calendario editorial',
  [InternalArea.IMPORTERS]: 'Importadores',
  [InternalArea.ADMINISTRATION]: 'Administración',
  [InternalArea.CATALOG]: 'Catálogo',
  [InternalArea.INFRASTRUCTURE]: 'Infraestructura',
  [InternalArea.OTHER]: 'Otros',
};

/** Runtime validator for the fixed internal area catalog. */
export function isInternalArea(value: unknown): value is InternalArea {
  return Object.values(InternalArea).some((area) => area === value);
}
