import { getMetadataArgsStorage } from 'typeorm';
import { AwardGenre } from '../entities/award-genre.entity';
import { AwardGenreEdition } from '../entities/award-genre-edition.entity';
import { AwardGenreEditionDisc } from '../entities/award-genre-edition-disc.entity';

describe('Awards TypeORM metadata', () => {
  it('defines the approved table names, defaults, and named constraints', () => {
    const storage = getMetadataArgsStorage();
    const tables = storage.tables.filter((table) =>
      table.name?.startsWith('award_'),
    );
    expect(tables.map(({ name }) => name).sort()).toEqual([
      'award_genre_edition_discs',
      'award_genre_editions',
      'award_genres',
    ]);

    const description = storage.columns.find(
      (column) =>
        column.target === AwardGenre && column.propertyName === 'description',
    );
    const isPublished = storage.columns.find(
      (column) =>
        column.target === AwardGenreEdition &&
        column.propertyName === 'isPublished',
    );
    expect(description?.options).toMatchObject({
      type: 'text',
      default: '',
    });
    expect(isPublished?.options).toMatchObject({
      type: 'boolean',
      default: false,
    });

    expect(storage.uniques.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        'UQ_award_genre_editions_genre_year',
        'UQ_award_genre_edition_discs_edition_disc',
        'UQ_award_genre_edition_discs_edition_position',
      ]),
    );
    expect(storage.checks.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        'CHK_award_genre_editions_year',
        'CHK_award_genre_edition_discs_position',
      ]),
    );
    expect(storage.joinColumns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: AwardGenreEdition,
          propertyName: 'awardGenre',
          foreignKeyConstraintName: 'FK_award_genre_editions_award_genre',
        }),
        expect.objectContaining({
          target: AwardGenreEditionDisc,
          propertyName: 'edition',
          foreignKeyConstraintName: 'FK_award_genre_edition_discs_edition',
        }),
        expect.objectContaining({
          target: AwardGenreEditionDisc,
          propertyName: 'disc',
          foreignKeyConstraintName: 'FK_award_genre_edition_discs_disc',
        }),
      ]),
    );
  });

  it('keeps every relation explicit and non-eager with the approved delete actions', () => {
    const relations = getMetadataArgsStorage().relations;
    const awardGenreEditions = relations.find(
      (relation) =>
        relation.target === AwardGenre && relation.propertyName === 'editions',
    );
    const editionAwardGenre = relations.find(
      (relation) =>
        relation.target === AwardGenreEdition &&
        relation.propertyName === 'awardGenre',
    );
    const editionDiscs = relations.find(
      (relation) =>
        relation.target === AwardGenreEdition &&
        relation.propertyName === 'editionDiscs',
    );
    const editionDiscEdition = relations.find(
      (relation) =>
        relation.target === AwardGenreEditionDisc &&
        relation.propertyName === 'edition',
    );
    const editionDiscDisc = relations.find(
      (relation) =>
        relation.target === AwardGenreEditionDisc &&
        relation.propertyName === 'disc',
    );

    expect(awardGenreEditions?.options).toMatchObject({ eager: false });
    expect(editionAwardGenre?.options).toMatchObject({
      eager: false,
      nullable: false,
      onDelete: 'CASCADE',
    });
    expect(editionDiscs?.options).toMatchObject({ eager: false });
    expect(editionDiscEdition?.options).toMatchObject({
      eager: false,
      nullable: false,
      onDelete: 'CASCADE',
    });
    expect(editionDiscDisc?.options).toMatchObject({
      eager: false,
      nullable: false,
      onDelete: 'NO ACTION',
    });
  });
});
