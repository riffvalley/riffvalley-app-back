import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRoadmap1798000000000 implements MigrationInterface {
  name = 'CreateRoadmap1798000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "roadmap_years" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "year" integer NOT NULL,
        CONSTRAINT "PK_roadmap_years" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_roadmap_years_year" UNIQUE ("year"),
        CONSTRAINT "CHK_roadmap_years_year" CHECK ("year" BETWEEN 1 AND 9999)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "roadmap_labels" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying(100) NOT NULL,
        "color" character varying(50) NOT NULL,
        CONSTRAINT "PK_roadmap_labels" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_roadmap_labels_name" UNIQUE ("name")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "roadmap_versions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "yearId" uuid NOT NULL,
        "name" character varying(100) NOT NULL,
        "order" integer NOT NULL,
        CONSTRAINT "PK_roadmap_versions" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_roadmap_versions_year_name" UNIQUE ("yearId", "name"),
        CONSTRAINT "UQ_roadmap_versions_year_order" UNIQUE ("yearId", "order") DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT "CHK_roadmap_versions_order" CHECK ("order" >= 0),
        CONSTRAINT "FK_roadmap_versions_year" FOREIGN KEY ("yearId")
          REFERENCES "roadmap_years"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "roadmap_objectives" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "versionId" uuid NOT NULL,
        "title" character varying(255) NOT NULL,
        "description" text NOT NULL,
        "labelId" uuid,
        "order" integer NOT NULL,
        CONSTRAINT "PK_roadmap_objectives" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_roadmap_objectives_version_order" UNIQUE ("versionId", "order") DEFERRABLE INITIALLY DEFERRED,
        CONSTRAINT "CHK_roadmap_objectives_order" CHECK ("order" >= 0),
        CONSTRAINT "FK_roadmap_objectives_version" FOREIGN KEY ("versionId")
          REFERENCES "roadmap_versions"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_roadmap_objectives_label" FOREIGN KEY ("labelId")
          REFERENCES "roadmap_labels"("id") ON DELETE SET NULL ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_roadmap_objectives_labelId"
        ON "roadmap_objectives" ("labelId")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "roadmap_objectives"');
    await queryRunner.query('DROP TABLE "roadmap_versions"');
    await queryRunner.query('DROP TABLE "roadmap_labels"');
    await queryRunner.query('DROP TABLE "roadmap_years"');
  }
}
