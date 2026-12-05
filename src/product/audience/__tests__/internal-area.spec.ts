import { SuggestionCategory } from '../../suggestions/entities/suggestion.entity';
import { Audience } from '../audience';
import {
  INTERNAL_AREA_LABELS,
  InternalArea,
  isInternalArea,
} from '../internal-area';
import {
  isCategoryCompatibleWithAudience,
  isPublicSuggestionCategory,
} from '../category-validation';

const expectedAreas: Array<[InternalArea, string]> = [
  [InternalArea.EDITORIAL, 'Editorial'],
  [InternalArea.WIKI, 'Wiki'],
  [InternalArea.EDITORIAL_CALENDAR, 'Calendario editorial'],
  [InternalArea.IMPORTERS, 'Importadores'],
  [InternalArea.ADMINISTRATION, 'Administración'],
  [InternalArea.CATALOG, 'Catálogo'],
  [InternalArea.INFRASTRUCTURE, 'Infraestructura'],
  [InternalArea.OTHER, 'Otros'],
];

describe('internal area catalog', () => {
  it.each(expectedAreas)(
    'keeps the stable ID and label for %s',
    (area, label) => {
      expect(isInternalArea(area)).toBe(true);
      expect(INTERNAL_AREA_LABELS[area]).toBe(label);
    },
  );

  it('contains exactly eight unique stable IDs', () => {
    const areaIds = Object.values(InternalArea);
    expect(areaIds).toEqual(expectedAreas.map(([area]) => area));
    expect(new Set(areaIds).size).toBe(8);
  });

  it('rejects unknown values and values derived from free text', () => {
    expect(isInternalArea('editorial-internal-label')).toBe(false);
    expect(isInternalArea('scope')).toBe(false);
    expect(isInternalArea('unknown')).toBe(false);
  });
});

describe('audience category compatibility', () => {
  it.each(Object.values(SuggestionCategory))(
    'preserves the public category %s',
    (category) => {
      expect(isPublicSuggestionCategory(category)).toBe(true);
      expect(isCategoryCompatibleWithAudience(Audience.PUBLIC, category)).toBe(
        true,
      );
    },
  );

  it('preserves the nine existing public category IDs', () => {
    expect(Object.values(SuggestionCategory)).toEqual([
      'albums',
      'artists',
      'votes',
      'statistics',
      'rankings',
      'events',
      'home',
      'account',
      'other',
    ]);
  });

  it.each(expectedAreas)(
    'accepts internal area %s for the internal catalog',
    (area) => {
      expect(isCategoryCompatibleWithAudience(Audience.INTERNAL, area)).toBe(
        true,
      );
      expect(isCategoryCompatibleWithAudience(Audience.PUBLIC, area)).toBe(
        area === InternalArea.OTHER,
      );
    },
  );

  it('rejects public categories for internal audience except the shared other ID', () => {
    expect(
      isCategoryCompatibleWithAudience(
        Audience.INTERNAL,
        SuggestionCategory.HOME,
      ),
    ).toBe(false);
    expect(
      isCategoryCompatibleWithAudience(
        Audience.INTERNAL,
        SuggestionCategory.OTHER,
      ),
    ).toBe(true);
  });

  it('rejects unknown categories and unknown audiences', () => {
    expect(
      isCategoryCompatibleWithAudience(Audience.INTERNAL, 'internal-tools'),
    ).toBe(false);
    expect(
      isCategoryCompatibleWithAudience(Audience.PUBLIC, 'internal-tools'),
    ).toBe(false);
    expect(
      isCategoryCompatibleWithAudience('unknown', InternalArea.EDITORIAL),
    ).toBe(false);
  });

  it('preserves nullable public history and leaves requiredness to contracts', () => {
    expect(isCategoryCompatibleWithAudience(Audience.PUBLIC, null)).toBe(true);
    expect(isCategoryCompatibleWithAudience(Audience.PUBLIC, undefined)).toBe(
      true,
    );
    expect(isCategoryCompatibleWithAudience(Audience.INTERNAL, null)).toBe(
      true,
    );
    expect(isCategoryCompatibleWithAudience(Audience.INTERNAL, undefined)).toBe(
      true,
    );
  });

  it('does not infer a category from scope-like free text', () => {
    expect(
      isCategoryCompatibleWithAudience(
        Audience.INTERNAL,
        'editorial-internal-label',
      ),
    ).toBe(false);
  });
});
