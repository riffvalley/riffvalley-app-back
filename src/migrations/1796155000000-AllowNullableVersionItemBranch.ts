import { MigrationInterface, QueryRunner } from 'typeorm';

export class AllowNullableVersionItemBranch1796155000000
  implements MigrationInterface
{
  name = 'AllowNullableVersionItemBranch1796155000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "version_item" ALTER COLUMN "branch" DROP NOT NULL',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [{ count }] = (await queryRunner.query(
      'SELECT COUNT(*)::int AS "count" FROM "version_item" WHERE "branch" IS NULL',
    )) as Array<{ count: number | string }>;

    if (Number(count) > 0) {
      throw new Error(
        'Cannot restore NOT NULL on version_item.branch while items have no branch',
      );
    }

    await queryRunner.query(
      'ALTER TABLE "version_item" ALTER COLUMN "branch" SET NOT NULL',
    );
  }
}
