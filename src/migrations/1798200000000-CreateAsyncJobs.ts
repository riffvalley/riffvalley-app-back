import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAsyncJobs1798200000000 implements MigrationInterface {
  name = 'CreateAsyncJobs1798200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "async_jobs" (
        "id" uuid NOT NULL,
        "kind" text NOT NULL,
        "status" text NOT NULL DEFAULT 'queued',
        "priority" integer NOT NULL DEFAULT 0,
        "payload" jsonb NOT NULL DEFAULT '{}',
        "idempotency_key" text,
        "attempt_count" integer NOT NULL DEFAULT 0,
        "max_attempts" integer NOT NULL DEFAULT 5,
        "available_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "locked_until" TIMESTAMP WITH TIME ZONE,
        "locked_by" text,
        "heartbeat_at" TIMESTAMP WITH TIME ZONE,
        "last_error" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "finished_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_async_jobs" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_async_jobs_status"
          CHECK ("status" IN ('queued', 'leased', 'succeeded', 'partially_succeeded', 'failed', 'cancelled')),
        CONSTRAINT "CHK_async_jobs_attempt_count"
          CHECK ("attempt_count" >= 0),
        CONSTRAINT "CHK_async_jobs_max_attempts"
          CHECK ("max_attempts" >= 1)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_async_jobs_idempotency_key"
      ON "async_jobs" ("idempotency_key")
      WHERE "idempotency_key" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_async_jobs_claim"
      ON "async_jobs" ("status", "available_at", "priority")
    `);

    await queryRunner.query(`
      CREATE TABLE "async_job_items" (
        "id" uuid NOT NULL,
        "job_id" uuid NOT NULL,
        "input_index" integer NOT NULL,
        "status" text NOT NULL DEFAULT 'queued',
        "payload" jsonb NOT NULL DEFAULT '{}',
        "idempotency_key" text,
        "attempt_count" integer NOT NULL DEFAULT 0,
        "max_attempts" integer NOT NULL DEFAULT 5,
        "available_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "locked_until" TIMESTAMP WITH TIME ZONE,
        "locked_by" text,
        "heartbeat_at" TIMESTAMP WITH TIME ZONE,
        "last_error" text,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "finished_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_async_job_items" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_async_job_items_status"
          CHECK ("status" IN ('queued', 'leased', 'succeeded', 'failed', 'skipped', 'cancelled')),
        CONSTRAINT "CHK_async_job_items_attempt_count"
          CHECK ("attempt_count" >= 0),
        CONSTRAINT "CHK_async_job_items_max_attempts"
          CHECK ("max_attempts" >= 1),
        CONSTRAINT "FK_async_job_items_job"
          FOREIGN KEY ("job_id") REFERENCES "async_jobs"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "UQ_async_job_items_job_index" UNIQUE ("job_id", "input_index")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_async_job_items_idempotency_key"
      ON "async_job_items" ("idempotency_key")
      WHERE "idempotency_key" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_async_job_items_claim"
      ON "async_job_items" ("job_id", "status", "available_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const rows = (await queryRunner.query(`
      SELECT EXISTS (SELECT 1 FROM "async_jobs") AS has_jobs
    `)) as Array<{ has_jobs: boolean }>;

    if (rows[0]?.has_jobs) {
      throw new Error(
        'Rollback de trabajos asíncronos cancelado: existen trabajos registrados; purgarlos eliminaría historial de ejecución.',
      );
    }

    await queryRunner.query('DROP INDEX "IDX_async_job_items_claim"');
    await queryRunner.query('DROP TABLE "async_job_items"');
    await queryRunner.query('DROP INDEX "IDX_async_jobs_claim"');
    await queryRunner.query('DROP TABLE "async_jobs"');
  }
}
