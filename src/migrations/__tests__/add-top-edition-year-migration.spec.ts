import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('AddTopEditionYear1797300000000 migration definition', () => {
  const migrationSource = readFileSync(
    resolve(__dirname, '../1797300000000-AddTopEditionYear.ts'),
    'utf8',
  ).replace(/\s+/g, ' ');

  it('backfills the editorial year from the existing publication date and constrains it', () => {
    expect(migrationSource).toContain(
      'ALTER TABLE "tops" ADD COLUMN "editionYear" integer',
    );
    expect(migrationSource).toContain(
      'UPDATE "tops" SET "editionYear" = EXTRACT(YEAR FROM "date")::integer',
    );
    expect(migrationSource).toContain(
      'ALTER TABLE "tops" ALTER COLUMN "editionYear" SET NOT NULL',
    );
    expect(migrationSource).toContain(
      'CHECK ("editionYear" BETWEEN 2020 AND 9999)',
    );
  });

  it('reverses only the edition year column and its constraint', () => {
    expect(migrationSource).toContain(
      'ALTER TABLE "tops" DROP CONSTRAINT "CHK_tops_editionYear"',
    );
    expect(migrationSource).toContain(
      'ALTER TABLE "tops" DROP COLUMN "editionYear"',
    );
  });
});
