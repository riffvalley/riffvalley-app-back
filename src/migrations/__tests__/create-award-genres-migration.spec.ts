import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('CreateAwardGenres migration definition', () => {
  const migrationSource = readFileSync(
    resolve(__dirname, '../1797506085000-CreateAwardGenres.ts'),
    'utf8',
  );
  const normalizedSource = migrationSource.replace(/\s+/g, ' ');

  it('creates only the three approved tables with matching constraints', () => {
    expect(normalizedSource.match(/CREATE TABLE/g)).toHaveLength(3);
    expect(normalizedSource).toContain('CREATE TABLE "award_genres"');
    expect(normalizedSource).toContain('CREATE TABLE "award_genre_editions"');
    expect(normalizedSource).toContain(
      'CREATE TABLE "award_genre_edition_discs"',
    );
    expect(normalizedSource).toContain(
      '"description" text NOT NULL DEFAULT \'\'',
    );
    expect(normalizedSource).toContain(
      '"isPublished" boolean NOT NULL DEFAULT false',
    );
    expect(normalizedSource).toContain('UNIQUE ("awardGenreId", "year")');
    expect(normalizedSource).toContain('UNIQUE ("editionId", "discId")');
    expect(normalizedSource).toContain('UNIQUE ("editionId", "position")');
    expect(normalizedSource).toContain(
      'CONSTRAINT "UQ_award_genre_editions_genre_year"',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "UQ_award_genre_edition_discs_edition_disc"',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "UQ_award_genre_edition_discs_edition_position"',
    );
    expect(normalizedSource).toContain('CHECK ("year" BETWEEN 1 AND 9999)');
    expect(normalizedSource).toContain('CHECK ("position" BETWEEN 1 AND 10)');
    expect(normalizedSource).toContain(
      'CONSTRAINT "FK_award_genre_editions_award_genre"',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "FK_award_genre_edition_discs_edition"',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "FK_award_genre_edition_discs_disc"',
    );
    expect(normalizedSource).toContain(
      'REFERENCES "award_genres"("id") ON DELETE CASCADE ON UPDATE NO ACTION',
    );
    expect(normalizedSource).toContain(
      'REFERENCES "award_genre_editions"("id") ON DELETE CASCADE ON UPDATE NO ACTION',
    );
    expect(normalizedSource).toContain(
      'REFERENCES "disc"("id") ON DELETE NO ACTION ON UPDATE NO ACTION',
    );
    expect(normalizedSource).not.toMatch(
      /CREATE INDEX|CREATE EXTENSION|ALTER TABLE|TRIGGER|CHECK \("isPublished"/i,
    );
  });

  it('rolls back only Award tables in reverse dependency order', () => {
    const dropStatements = migrationSource.match(/DROP TABLE ".*"/g);
    expect(dropStatements).toEqual([
      'DROP TABLE "award_genre_edition_discs"',
      'DROP TABLE "award_genre_editions"',
      'DROP TABLE "award_genres"',
    ]);
    expect(migrationSource).not.toMatch(
      /DROP EXTENSION|DROP TABLE "disc"|DELETE FROM|TRUNCATE/i,
    );
  });
});
