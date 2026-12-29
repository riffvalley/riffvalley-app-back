import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReconcileCatalogImportAction1798700000000
  implements MigrationInterface
{
  name = 'AddReconcileCatalogImportAction1798700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "catalog_import_actions" DROP CONSTRAINT "CHK_catalog_import_actions_action"`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_import_actions" ADD CONSTRAINT "CHK_catalog_import_actions_action"
       CHECK ("action" IN ('pause', 'resume', 'cancel', 'retry', 'resolve', 'discard', 'reconcile'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "catalog_import_actions" WHERE "action" = 'reconcile'`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_import_actions" DROP CONSTRAINT "CHK_catalog_import_actions_action"`,
    );
    await queryRunner.query(
      `ALTER TABLE "catalog_import_actions" ADD CONSTRAINT "CHK_catalog_import_actions_action"
       CHECK ("action" IN ('pause', 'resume', 'cancel', 'retry', 'resolve', 'discard'))`,
    );
  }
}
