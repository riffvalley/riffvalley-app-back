import { SuggestionCategory } from '../suggestions/entities/suggestion.entity';
import { Audience, isAudience } from './audience';
import { isInternalArea } from './internal-area';

/** Runtime validator for the existing public Suggestions category catalog. */
export function isPublicSuggestionCategory(
  value: unknown,
): value is SuggestionCategory {
  return Object.values(SuggestionCategory).some(
    (category) => category === value,
  );
}

/** Validates the selected catalog while preserving null historical categories. */
export function isCategoryCompatibleWithAudience(
  audience: unknown,
  category: unknown,
): boolean {
  if (!isAudience(audience)) return false;
  if (category === null || category === undefined) return true;

  return audience === Audience.PUBLIC
    ? isPublicSuggestionCategory(category)
    : isInternalArea(category);
}
