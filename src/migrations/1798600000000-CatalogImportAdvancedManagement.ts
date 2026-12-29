import { MigrationInterface, QueryRunner } from 'typeorm';

export class CatalogImportAdvancedManagement1798600000000
  implements MigrationInterface
{
  name = 'CatalogImportAdvancedManagement1798600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "async_jobs" DROP CONSTRAINT "CHK_async_jobs_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "async_jobs" ADD CONSTRAINT "CHK_async_jobs_status"
       CHECK ("status" IN ('queued', 'leased', 'paused', 'succeeded', 'partially_succeeded', 'failed', 'cancelled'))`,
    );

    await queryRunner.query(
      `ALTER TABLE "catalog_import_rows" DROP CONSTRAINT "CHK_catalog_import_rows_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_import_rows" ADD CONSTRAINT "CHK_catalog_import_rows_status"
       CHECK ("status" IN ('pending', 'processing', 'created', 'unchanged', 'updated', 'conflict', 'invalid', 'failed', 'discarded'))`,
    );

    await queryRunner.query(
      `ALTER TABLE "catalog_imports"
       ADD "discarded_rows" integer NOT NULL DEFAULT 0,
       ADD "retry_count" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_imports" DROP CONSTRAINT "CHK_catalog_imports_counters_nonnegative"`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_imports" ADD CONSTRAINT "CHK_catalog_imports_counters_nonnegative"
       CHECK ("total_rows" >= 0 AND "pending_rows" >= 0 AND "processing_rows" >= 0 AND "created_rows" >= 0 AND "unchanged_rows" >= 0 AND "updated_rows" >= 0 AND "conflict_rows" >= 0 AND "invalid_rows" >= 0 AND "failed_rows" >= 0 AND "discarded_rows" >= 0 AND "processed_rows" >= 0 AND "version" >= 0 AND "retry_count" >= 0)`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_imports" DROP CONSTRAINT "CHK_catalog_imports_counters_consistent"`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_imports" ADD CONSTRAINT "CHK_catalog_imports_counters_consistent"
       CHECK (
         "processed_rows" = "created_rows" + "unchanged_rows" + "updated_rows" + "conflict_rows" + "invalid_rows" + "failed_rows" + "discarded_rows"
         AND "pending_rows" + "processing_rows" + "processed_rows" = "total_rows"
       )`,
    );

    await queryRunner.query(`
      CREATE TABLE "catalog_import_actions" (
        "id" uuid NOT NULL,
        "import_id" uuid NOT NULL,
        "action" text NOT NULL,
        "actor_id" uuid NOT NULL,
        "note" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_catalog_import_actions" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_catalog_import_actions_action"
          CHECK ("action" IN ('pause', 'resume', 'cancel', 'retry', 'resolve', 'discard')),
        CONSTRAINT "FK_catalog_import_actions_import"
          FOREIGN KEY ("import_id") REFERENCES "catalog_imports"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_catalog_import_actions_import_created"
      ON "catalog_import_actions" ("import_id", "created_at" DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "catalog_import_actions"');
    await queryRunner.query(
      `ALTER TABLE "catalog_imports" DROP CONSTRAINT "CHK_catalog_imports_counters_consistent"`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_imports" DROP CONSTRAINT "CHK_catalog_imports_counters_nonnegative"`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_imports" DROP COLUMN "discarded_rows"`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_imports" DROP COLUMN "retry_count"`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_imports" ADD CONSTRAINT "CHK_catalog_imports_counters_consistent"
       CHECK (
         "processed_rows" = "created_rows" + "unchanged_rows" + "updated_rows" + "conflict_rows" + "invalid_rows" + "failed_rows"
         AND "pending_rows" + "processing_rows" + "processed_rows" = "total_rows"
       )`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_imports" ADD CONSTRAINT "CHK_catalog_imports_counters_nonnegative"
       CHECK ("total_rows" >= 0 AND "pending_rows" >= 0 AND "processing_rows" >= 0 AND "created_rows" >= 0 AND "unchanged_rows" >= 0 AND "updated_rows" >= 0 AND "conflict_rows" >= 0 AND "invalid_rows" >= 0 AND "failed_rows" >= 0 AND "processed_rows" >= 0 AND "version" >= 0)`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_import_rows" DROP CONSTRAINT "CHK_catalog_import_rows_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_import_rows" ADD CONSTRAINT "CHK_catalog_import_rows_status"
       CHECK ("status" IN ('pending', 'processing', 'created', 'unchanged', 'updated', 'conflict', 'invalid', 'failed'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "async_jobs" DROP CONSTRAINT "CHK_async_jobs_status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "async_jobs" ADD CONSTRAINT "CHK_async_jobs_status"
       CHECK ("status" IN ('queued', 'leased', 'succeeded', 'partially_succeeded', 'failed', 'cancelled'))`,
    );
  }
}
