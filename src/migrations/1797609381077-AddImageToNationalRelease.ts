import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddImageToNationalRelease1797609381077
  implements MigrationInterface
{
  name = 'AddImageToNationalRelease1797609381077';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "national_release" ADD "image" text',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "national_release" DROP COLUMN "image"',
    );
  }
}
