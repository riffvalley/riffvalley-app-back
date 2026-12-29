import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateEventSources1798500000000 implements MigrationInterface {
  name = 'CreateEventSources1798500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "event_sources" (
        "id" uuid NOT NULL,
        "event_id" uuid NOT NULL,
        "source" varchar(60) NOT NULL,
        "external_id" varchar(200),
        "url" text,
        "metadata" jsonb NOT NULL DEFAULT '{}',
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_event_sources" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_event_sources_source_nonempty"
          CHECK (char_length(btrim("source")) > 0),
        CONSTRAINT "CHK_event_sources_external_id_nonempty"
          CHECK ("external_id" IS NULL OR char_length(btrim("external_id")) > 0),
        CONSTRAINT "FK_event_sources_event"
          FOREIGN KEY ("event_id") REFERENCES "events"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_event_sources_identity"
      ON "event_sources" ("source", "external_id")
      WHERE "external_id" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_event_sources_event"
      ON "event_sources" ("event_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "event_sources"');
  }
}
