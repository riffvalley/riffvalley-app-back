import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('AddRoadmapCompletedAndTargetDate1798100000000 migration definition', () => {
  const migrationSource = readFileSync(
    resolve(__dirname, '../1798100000000-AddRoadmapCompletedAndTargetDate.ts'),
    'utf8',
  );
  const [upSource, downSource] = migrationSource.split(/public async down\(/);
  const normalizedUp = upSource.replace(/\s+/g, ' ');
  const normalizedDown = downSource.replace(/\s+/g, ' ');

  it('adds only targetDate to roadmap_versions and completed to roadmap_objectives', () => {
    expect(normalizedUp.match(/ALTER TABLE/g)).toHaveLength(2);
    expect(normalizedUp).toContain(
      'ALTER TABLE "roadmap_versions" ADD COLUMN "targetDate" date',
    );
    expect(normalizedUp).toContain(
      'ALTER TABLE "roadmap_objectives" ADD COLUMN "completed" boolean NOT NULL DEFAULT false',
    );
    expect(normalizedUp).not.toMatch(
      /DROP COLUMN|DROP TABLE|CREATE TABLE|TRUNCATE|UPDATE "/i,
    );
  });

  it('drops only the two added columns in reverse order', () => {
    const drops = downSource.match(/DROP COLUMN ".*"/g);
    expect(drops).toEqual([
      'DROP COLUMN "completed"',
      'DROP COLUMN "targetDate"',
    ]);
    expect(normalizedDown).not.toMatch(
      /DROP TABLE|DROP COLUMN "(?!completed|targetDate)|TRUNCATE|DELETE FROM/i,
    );
  });
});
