import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('CreateRoadmap1798000000000 migration definition', () => {
  const migrationSource = readFileSync(
    resolve(__dirname, '../1798000000000-CreateRoadmap.ts'),
    'utf8',
  );
  const normalizedSource = migrationSource.replace(/\s+/g, ' ');

  it('creates the four roadmap tables with integrity constraints and indexes', () => {
    expect(normalizedSource.match(/CREATE TABLE/g)).toHaveLength(4);
    expect(normalizedSource).toContain('CREATE TABLE "roadmap_years"');
    expect(normalizedSource).toContain('CREATE TABLE "roadmap_labels"');
    expect(normalizedSource).toContain('CREATE TABLE "roadmap_versions"');
    expect(normalizedSource).toContain('CREATE TABLE "roadmap_objectives"');

    expect(normalizedSource).toContain(
      '"id" uuid NOT NULL DEFAULT uuid_generate_v4()',
    );
    expect(normalizedSource).toContain('"year" integer NOT NULL');
    expect(normalizedSource).toContain(
      '"name" character varying(100) NOT NULL',
    );
    expect(normalizedSource).toContain(
      '"color" character varying(50) NOT NULL',
    );
    expect(normalizedSource).toContain('"yearId" uuid NOT NULL');
    expect(normalizedSource).toContain('"order" integer NOT NULL');
    expect(normalizedSource).toContain('"versionId" uuid NOT NULL');
    expect(normalizedSource).toContain(
      '"title" character varying(255) NOT NULL',
    );
    expect(normalizedSource).toContain('"description" text NOT NULL');
    expect(normalizedSource).toContain('"labelId" uuid');

    expect(normalizedSource).toContain(
      'CONSTRAINT "PK_roadmap_years" PRIMARY KEY ("id")',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "PK_roadmap_labels" PRIMARY KEY ("id")',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "PK_roadmap_versions" PRIMARY KEY ("id")',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "PK_roadmap_objectives" PRIMARY KEY ("id")',
    );

    expect(normalizedSource).toContain(
      'CONSTRAINT "UQ_roadmap_years_year" UNIQUE ("year")',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "UQ_roadmap_labels_name" UNIQUE ("name")',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "UQ_roadmap_versions_year_name" UNIQUE ("yearId", "name")',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "UQ_roadmap_versions_year_order" UNIQUE ("yearId", "order") DEFERRABLE INITIALLY DEFERRED',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "UQ_roadmap_objectives_version_order" UNIQUE ("versionId", "order") DEFERRABLE INITIALLY DEFERRED',
    );

    expect(normalizedSource).toContain(
      'CONSTRAINT "CHK_roadmap_years_year" CHECK ("year" BETWEEN 1 AND 9999)',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "CHK_roadmap_versions_order" CHECK ("order" >= 0)',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "CHK_roadmap_objectives_order" CHECK ("order" >= 0)',
    );

    expect(normalizedSource).toContain(
      'CONSTRAINT "FK_roadmap_versions_year" FOREIGN KEY ("yearId") REFERENCES "roadmap_years"("id") ON DELETE CASCADE ON UPDATE NO ACTION',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "FK_roadmap_objectives_version" FOREIGN KEY ("versionId") REFERENCES "roadmap_versions"("id") ON DELETE CASCADE ON UPDATE NO ACTION',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "FK_roadmap_objectives_label" FOREIGN KEY ("labelId") REFERENCES "roadmap_labels"("id") ON DELETE SET NULL ON UPDATE NO ACTION',
    );

    expect(normalizedSource).toContain(
      'CREATE INDEX "IDX_roadmap_objectives_labelId" ON "roadmap_objectives" ("labelId")',
    );
    expect(normalizedSource).not.toMatch(
      /CREATE EXTENSION|ALTER TABLE|TRIGGER|DROP CONSTRAINT/i,
    );
  });

  it('rolls back only the four Roadmap tables in reverse dependency order', () => {
    const dropStatements = migrationSource.match(/DROP TABLE ".*"/g);
    expect(dropStatements).toEqual([
      'DROP TABLE "roadmap_objectives"',
      'DROP TABLE "roadmap_versions"',
      'DROP TABLE "roadmap_labels"',
      'DROP TABLE "roadmap_years"',
    ]);
    expect(migrationSource).not.toMatch(
      /DROP EXTENSION|DELETE FROM|TRUNCATE|DROP INDEX/i,
    );
  });
});
