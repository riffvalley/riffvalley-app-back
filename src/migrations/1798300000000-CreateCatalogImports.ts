import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCatalogImports1798300000000 implements MigrationInterface {
  name = 'CreateCatalogImports1798300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "catalog_imports" (
        "id" uuid NOT NULL,
        "owner_id" uuid NOT NULL,
        "source" text NOT NULL,
        "title" text,
        "status" text NOT NULL DEFAULT 'draft',
        "config" jsonb NOT NULL DEFAULT '{}',
        "metadata" jsonb NOT NULL DEFAULT '{}',
        "async_job_id" uuid,
        "total_rows" integer NOT NULL DEFAULT 0,
        "pending_rows" integer NOT NULL DEFAULT 0,
        "processing_rows" integer NOT NULL DEFAULT 0,
        "created_rows" integer NOT NULL DEFAULT 0,
        "unchanged_rows" integer NOT NULL DEFAULT 0,
        "updated_rows" integer NOT NULL DEFAULT 0,
        "conflict_rows" integer NOT NULL DEFAULT 0,
        "invalid_rows" integer NOT NULL DEFAULT 0,
        "failed_rows" integer NOT NULL DEFAULT 0,
        "processed_rows" integer NOT NULL DEFAULT 0,
        "version" integer NOT NULL DEFAULT 0,
        "last_error" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "validated_at" TIMESTAMP WITH TIME ZONE,
        "started_at" TIMESTAMP WITH TIME ZONE,
        "finished_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_catalog_imports" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_catalog_imports_status"
          CHECK ("status" IN ('draft', 'validating', 'ready', 'queued', 'running', 'paused', 'cancelling', 'cancelled', 'succeeded', 'partially_succeeded', 'failed')),
        CONSTRAINT "CHK_catalog_imports_counters_nonnegative"
          CHECK ("total_rows" >= 0 AND "pending_rows" >= 0 AND "processing_rows" >= 0 AND "created_rows" >= 0 AND "unchanged_rows" >= 0 AND "updated_rows" >= 0 AND "conflict_rows" >= 0 AND "invalid_rows" >= 0 AND "failed_rows" >= 0 AND "processed_rows" >= 0 AND "version" >= 0),
        CONSTRAINT "CHK_catalog_imports_counters_consistent"
          CHECK (
            "processed_rows" = "created_rows" + "unchanged_rows" + "updated_rows" + "conflict_rows" + "invalid_rows" + "failed_rows"
            AND "pending_rows" + "processing_rows" + "processed_rows" = "total_rows"
          ),
        CONSTRAINT "FK_catalog_imports_owner"
          FOREIGN KEY ("owner_id") REFERENCES "users"("id")
          ON DELETE RESTRICT ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_catalog_imports_owner_created"
      ON "catalog_imports" ("owner_id", "created_at" DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_catalog_imports_status"
      ON "catalog_imports" ("status")
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_catalog_imports_async_job"
      ON "catalog_imports" ("async_job_id")
      WHERE "async_job_id" IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE TABLE "catalog_import_rows" (
        "id" uuid NOT NULL,
        "import_id" uuid NOT NULL,
        "client_row_id" uuid NOT NULL,
        "row_index" integer NOT NULL,
        "status" text NOT NULL DEFAULT 'pending',
        "raw" jsonb NOT NULL,
        "normalized" jsonb,
        "content_hash" char(64) NOT NULL,
        "provenance" jsonb,
        "reason_code" text,
        "message" text,
        "details" jsonb,
        "attempt_count" integer NOT NULL DEFAULT 0,
        "last_attempt_at" TIMESTAMP WITH TIME ZONE,
        "event_id" uuid,
        "async_job_item_id" uuid,
        "authorized_by" uuid,
        "authorized_at" TIMESTAMP WITH TIME ZONE,
        "authorization_note" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_catalog_import_rows" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_catalog_import_rows_status"
          CHECK ("status" IN ('pending', 'processing', 'created', 'unchanged', 'updated', 'conflict', 'invalid', 'failed')),
        CONSTRAINT "CHK_catalog_import_rows_attempt_count"
          CHECK ("attempt_count" >= 0),
        CONSTRAINT "CHK_catalog_import_rows_content_hash"
          CHECK ("content_hash" ~ '^[a-f0-9]{64}$'),
        CONSTRAINT "CHK_catalog_import_rows_result"
          CHECK (
            ("status" IN ('created', 'unchanged', 'updated') AND "event_id" IS NOT NULL)
            OR "status" NOT IN ('created', 'unchanged', 'updated')
          ),
        CONSTRAINT "CHK_catalog_import_rows_authorization"
          CHECK (
            ("status" = 'updated' AND "authorized_by" IS NOT NULL AND "authorized_at" IS NOT NULL)
            OR "status" <> 'updated'
          ),
        CONSTRAINT "UQ_catalog_import_rows_identity" UNIQUE ("import_id", "client_row_id"),
        CONSTRAINT "FK_catalog_import_rows_import"
          FOREIGN KEY ("import_id") REFERENCES "catalog_imports"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_catalog_import_rows_event"
          FOREIGN KEY ("event_id") REFERENCES "events"("id")
          ON DELETE SET NULL ON UPDATE NO ACTION,
        CONSTRAINT "FK_catalog_import_rows_authorizer"
          FOREIGN KEY ("authorized_by") REFERENCES "users"("id")
          ON DELETE SET NULL ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_catalog_import_rows_import_status"
      ON "catalog_import_rows" ("import_id", "status")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_catalog_import_rows_import_order"
      ON "catalog_import_rows" ("import_id", "row_index")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_catalog_import_rows_event"
      ON "catalog_import_rows" ("event_id")
      WHERE "event_id" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const rows = (await queryRunner.query(`
      SELECT EXISTS (SELECT 1 FROM "catalog_imports") AS has_imports
    `)) as Array<{ has_imports: boolean }>;

    if (rows[0]?.has_imports) {
      throw new Error(
        'Rollback de importaciones de catálogo cancelado: existen importaciones registradas; eliminarlas borraría historial editorial.',
      );
    }

    await queryRunner.query('DROP TABLE "catalog_import_rows"');
    await queryRunner.query('DROP TABLE "catalog_imports"');
  }
}
