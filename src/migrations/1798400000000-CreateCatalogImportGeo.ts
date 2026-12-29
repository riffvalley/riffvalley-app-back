import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCatalogImportGeo1798400000000 implements MigrationInterface {
  name = 'CreateCatalogImportGeo1798400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "catalog_import_geo_runs" (
        "id" uuid NOT NULL,
        "import_id" uuid NOT NULL,
        "async_job_id" uuid,
        "total_keys" integer NOT NULL DEFAULT 0,
        "keys" text[] NOT NULL DEFAULT '{}',
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "finished_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_catalog_import_geo_runs" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_catalog_import_geo_runs_total_nonnegative"
          CHECK ("total_keys" >= 0),
        CONSTRAINT "FK_catalog_import_geo_runs_import"
          FOREIGN KEY ("import_id") REFERENCES "catalog_imports"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_catalog_import_geo_runs_open_import"
      ON "catalog_import_geo_runs" ("import_id")
      WHERE "finished_at" IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_catalog_import_geo_runs_import_created"
      ON "catalog_import_geo_runs" ("import_id", "created_at" DESC)
    `);
    await queryRunner.query(`
      CREATE TABLE "geo_lookup_cache" (
        "key" text NOT NULL,
        "kind" text NOT NULL DEFAULT 'locality',
        "locality_id" uuid,
        "status" text NOT NULL,
        "latitude" double precision,
        "longitude" double precision,
        "osm_type" varchar(16),
        "osm_id" varchar(32),
        "attempts" integer NOT NULL DEFAULT 0,
        "last_error" text,
        "last_attempt_at" TIMESTAMP WITH TIME ZONE,
        "next_retry_at" TIMESTAMP WITH TIME ZONE,
        "query" text NOT NULL DEFAULT '',
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_geo_lookup_cache" PRIMARY KEY ("key"),
        CONSTRAINT "CHK_geo_lookup_cache_status"
          CHECK ("status" IN ('resolved', 'not_found', 'transient_error', 'needs_review')),
        CONSTRAINT "CHK_geo_lookup_cache_coordinates_pair"
          CHECK (("latitude" IS NULL) = ("longitude" IS NULL)),
        CONSTRAINT "FK_geo_lookup_cache_locality"
          FOREIGN KEY ("locality_id") REFERENCES "localities"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_geo_lookup_cache_status_retry"
      ON "geo_lookup_cache" ("status", "next_retry_at")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_geo_lookup_cache_locality"
      ON "geo_lookup_cache" ("locality_id")
      WHERE "locality_id" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "geo_lookup_cache"');
    await queryRunner.query('DROP TABLE "catalog_import_geo_runs"');
  }
}
