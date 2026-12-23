import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('CreateTops1797224206234 migration definition', () => {
  const migrationSource = readFileSync(
    resolve(__dirname, '../1797224206234-CreateTops.ts'),
    'utf8',
  );

  it('creates only the approved columns, defaults, and Disc foreign key', () => {
    const normalizedSource = migrationSource.replace(/\s+/g, ' ');
    expect(normalizedSource).toContain('CREATE TABLE "tops"');
    expect(normalizedSource).toContain(
      '"id" uuid NOT NULL DEFAULT uuid_generate_v4()',
    );
    expect(normalizedSource).toContain('"title" text NOT NULL');
    expect(normalizedSource).toContain('"discId" uuid NOT NULL');
    expect(normalizedSource).toContain('"articleUrl" character varying(500)');
    expect(normalizedSource).toContain('"date" date NOT NULL');
    expect(normalizedSource).toContain('"instagramUrl" character varying(500)');
    expect(normalizedSource).toContain('"coverKey" character varying(1024)');
    expect(normalizedSource).toContain(
      '"isPublished" boolean NOT NULL DEFAULT false',
    );
    expect(normalizedSource).toContain(
      '"createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()',
    );
    expect(normalizedSource).toContain(
      '"updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "PK_tops" PRIMARY KEY ("id")',
    );
    expect(normalizedSource).toContain(
      'CONSTRAINT "FK_tops_disc" FOREIGN KEY ("discId") REFERENCES "disc"("id") ON DELETE NO ACTION ON UPDATE NO ACTION',
    );
    expect(normalizedSource).not.toMatch(
      /CREATE INDEX|UNIQUE|sortOrder|"year"/i,
    );
    expect(normalizedSource).not.toMatch(
      /CREATE EXTENSION|ALTER TABLE "disc"/i,
    );
  });

  it('rolls back only the new Tops table', () => {
    expect(migrationSource).toContain('DROP TABLE "tops"');
    expect(migrationSource).not.toMatch(
      /DROP EXTENSION|DROP TABLE "disc"|DELETE FROM|TRUNCATE/i,
    );
  });
});
