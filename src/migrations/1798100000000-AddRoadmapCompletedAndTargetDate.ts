import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRoadmapCompletedAndTargetDate1798100000000
  implements MigrationInterface
{
  name = 'AddRoadmapCompletedAndTargetDate1798100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "roadmap_versions" ADD COLUMN "targetDate" date',
    );
    await queryRunner.query(
      'ALTER TABLE "roadmap_objectives" ADD COLUMN "completed" boolean NOT NULL DEFAULT false',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "roadmap_objectives" DROP COLUMN "completed"',
    );
    await queryRunner.query(
      'ALTER TABLE "roadmap_versions" DROP COLUMN "targetDate"',
    );
  }
}
