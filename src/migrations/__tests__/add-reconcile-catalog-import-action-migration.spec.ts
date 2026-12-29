import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('AddReconcileCatalogImportAction1798700000000 migration', () => {
  const source = readFileSync(
    resolve(__dirname, '../1798700000000-AddReconcileCatalogImportAction.ts'),
    'utf8',
  ).replace(/\s+/gu, ' ');

  it('extends the actions check with reconcile without touching other tables', () => {
    expect(source).toContain(
      'ALTER TABLE "catalog_import_actions" DROP CONSTRAINT "CHK_catalog_import_actions_action"',
    );
    expect(source).toContain("'reconcile'");
    expect(source).not.toContain('DROP TABLE');
    expect(source).not.toContain('catalog_imports');
    expect(source).not.toContain('async_job');
  });

  it('removes reconcile audit rows before restoring the previous check', () => {
    const down = source.slice(source.indexOf('public async down'));
    expect(down).toContain(
      `DELETE FROM "catalog_import_actions" WHERE "action" = 'reconcile'`,
    );
    expect(down).toContain(
      `CHECK ("action" IN ('pause', 'resume', 'cancel', 'retry', 'resolve', 'discard'))`,
    );
  });
});
