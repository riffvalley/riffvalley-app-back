import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('AddImageToNationalRelease migration', () => {
  const migrationSource = readFileSync(
    resolve(__dirname, '../1797609381077-AddImageToNationalRelease.ts'),
    'utf8',
  );

  it('adds a nullable text image column and drops only that column on rollback', () => {
    expect(migrationSource).toContain(
      'ALTER TABLE "national_release" ADD "image" text',
    );
    expect(migrationSource).toContain(
      'ALTER TABLE "national_release" DROP COLUMN "image"',
    );
    expect(migrationSource).not.toMatch(/NOT NULL|DEFAULT|DROP TABLE/i);
  });
});
