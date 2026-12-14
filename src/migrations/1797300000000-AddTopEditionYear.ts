import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTopEditionYear1797300000000 implements MigrationInterface {
  name = 'AddTopEditionYear1797300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "tops" ADD COLUMN "editionYear" integer',
    );
    await queryRunner.query(
      'UPDATE "tops" SET "editionYear" = EXTRACT(YEAR FROM "date")::integer',
    );
    await queryRunner.query(
      'ALTER TABLE "tops" ALTER COLUMN "editionYear" SET NOT NULL',
    );
    await queryRunner.query(
      'ALTER TABLE "tops" ADD CONSTRAINT "CHK_tops_editionYear" CHECK ("editionYear" BETWEEN 2020 AND 9999)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "tops" DROP CONSTRAINT "CHK_tops_editionYear"',
    );
    await queryRunner.query('ALTER TABLE "tops" DROP COLUMN "editionYear"');
  }
}
