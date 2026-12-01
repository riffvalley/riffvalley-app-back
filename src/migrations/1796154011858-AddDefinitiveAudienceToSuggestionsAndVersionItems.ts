import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDefinitiveAudienceToSuggestionsAndVersionItems1796154011858
  implements MigrationInterface
{
  name = 'AddDefinitiveAudienceToSuggestionsAndVersionItems1796154011858';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      "CREATE TYPE \"audience_enum\" AS ENUM ('public', 'internal')",
    );
    await queryRunner.query(
      "CREATE TYPE \"internal_area_enum\" AS ENUM ('editorial', 'wiki', 'editorial_calendar', 'importers', 'administration', 'catalog', 'infrastructure', 'other')",
    );
    await queryRunner.query(
      'ALTER TABLE "suggestion" ADD COLUMN "audience" "audience_enum", ADD COLUMN "internalArea" "internal_area_enum"',
    );
    await queryRunner.query(
      'ALTER TABLE "version_item" ADD COLUMN "audience" "audience_enum", ADD COLUMN "internalArea" "internal_area_enum"',
    );
    await queryRunner.query('UPDATE "suggestion" SET "audience" = \'public\'');
    await queryRunner.query(
      'UPDATE "version_item" SET "audience" = \'public\'',
    );
    await queryRunner.query(
      `ALTER TABLE "suggestion"
        ALTER COLUMN "audience" SET NOT NULL,
        ADD CONSTRAINT "CHK_suggestion_audience_category"
          CHECK (
            ("audience" = 'public' AND (
              "category" IS NULL OR
              "category" IN (
                'albums', 'artists', 'votes', 'statistics', 'rankings',
                'events', 'home', 'account', 'other'
              )
            )) OR ("audience" = 'internal' AND "category" IS NULL)
          ),
        ADD CONSTRAINT "CHK_suggestion_internal_area_audience"
          CHECK ("internalArea" IS NULL OR "audience" = 'internal')`,
    );
    await queryRunner.query(
      `ALTER TABLE "version_item"
        ALTER COLUMN "audience" SET NOT NULL,
        ADD CONSTRAINT "CHK_version_item_internal_area_audience"
          CHECK ("internalArea" IS NULL OR "audience" = 'internal')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [{ count }] = (await queryRunner.query(
      `SELECT (
        (SELECT COUNT(*) FROM "suggestion"
          WHERE "audience" = 'internal' OR "internalArea" IS NOT NULL) +
        (SELECT COUNT(*) FROM "version_item"
          WHERE "audience" = 'internal' OR "internalArea" IS NOT NULL)
      )::int AS "count"`,
    )) as Array<{ count: number | string }>;

    if (Number(count) > 0) {
      throw new Error(
        'Cannot revert audience migration while internal audience data exists',
      );
    }

    await queryRunner.query(
      `ALTER TABLE "suggestion"
        DROP CONSTRAINT "CHK_suggestion_audience_category",
        DROP CONSTRAINT "CHK_suggestion_internal_area_audience",
        DROP COLUMN "internalArea",
        DROP COLUMN "audience"`,
    );
    await queryRunner.query(
      `ALTER TABLE "version_item"
        DROP CONSTRAINT "CHK_version_item_internal_area_audience",
        DROP COLUMN "internalArea",
        DROP COLUMN "audience"`,
    );
    await queryRunner.query('DROP TYPE "internal_area_enum"');
    await queryRunner.query('DROP TYPE "audience_enum"');
  }
}
