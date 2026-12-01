import { getMetadataArgsStorage } from 'typeorm';
import { Suggestion } from '../../suggestions/entities/suggestion.entity';
import { Version } from '../../versions/entities/version.entity';
import { VersionItem } from '../../versions/entities/version-item.entity';
import {
  Audience,
  haveCompatibleAudiences,
  isAudience,
  resolveAudience,
} from '../audience';

describe('audience model', () => {
  it.each([Audience.PUBLIC, Audience.INTERNAL])(
    'accepts the supported audience %s',
    (audience) => {
      expect(isAudience(audience)).toBe(true);
      expect(resolveAudience(audience)).toBe(audience);
    },
  );

  it.each(['', 'private', 'PUBLIC', 'internal-tools', 1, false])(
    'rejects unknown audience value %s',
    (audience) => {
      expect(isAudience(audience)).toBe(false);
      expect(resolveAudience(audience)).toBeNull();
    },
  );

  it('treats an absent historical classification as public', () => {
    expect(resolveAudience(undefined)).toBe(Audience.PUBLIC);
    expect(resolveAudience(null)).toBe(Audience.PUBLIC);
  });

  it.each([
    [Audience.PUBLIC, Audience.PUBLIC, true],
    [Audience.INTERNAL, Audience.INTERNAL, true],
    [Audience.PUBLIC, Audience.INTERNAL, false],
    [Audience.INTERNAL, Audience.PUBLIC, false],
    ['unknown', Audience.PUBLIC, false],
  ])(
    'compares report and item audiences with no cross-audience links',
    (source, target, compatible) => {
      expect(haveCompatibleAudiences(source, target)).toBe(compatible);
    },
  );

  it('preserves the existing report/item/version relations and scope field', () => {
    const metadata = getMetadataArgsStorage();
    const reportToItem = metadata.relations.find(
      (relation) =>
        relation.target === Suggestion &&
        relation.propertyName === 'versionItem' &&
        relation.relationType === 'many-to-one',
    );
    const itemToVersion = metadata.relations.find(
      (relation) =>
        relation.target === VersionItem &&
        relation.propertyName === 'version' &&
        relation.relationType === 'many-to-one',
    );
    const versionToItems = metadata.relations.find(
      (relation) =>
        relation.target === Version &&
        relation.propertyName === 'items' &&
        relation.relationType === 'one-to-many',
    );
    const scope = metadata.columns.find(
      (column) =>
        column.target === VersionItem && column.propertyName === 'scope',
    );

    expect(reportToItem?.options?.nullable).toBe(true);
    expect(itemToVersion?.options?.nullable).toBe(true);
    expect(versionToItems).toBeDefined();
    expect(scope?.options).toEqual(
      expect.objectContaining({ type: 'varchar', length: 100, nullable: true }),
    );
  });
});
