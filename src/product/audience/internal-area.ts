import { SuggestionCategory } from '../suggestions/entities/suggestion.entity';
import { Audience, isAudience } from './audience';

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

/** Runtime validator for the existing public Suggestions category catalog. */
export function isPublicSuggestionCategory(
  value: unknown,
): value is SuggestionCategory {
  return Object.values(SuggestionCategory).some(
    (category) => category === value,
  );
}

/**
 * Validates a category against the catalog selected by audience. Missing values
 * remain valid because public history may be uncategorized and internalArea is
 * optional; callers must apply any future requiredness rule separately.
 */
export function isCategoryCompatibleWithAudience(
  audience: unknown,
  category: unknown,
): boolean {
  if (!isAudience(audience)) {
    return false;
  }

  if (category === null || category === undefined) {
    return true;
  }

  return audience === Audience.PUBLIC
    ? isPublicSuggestionCategory(category)
    : isInternalArea(category);
}
