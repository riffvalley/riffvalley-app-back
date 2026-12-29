import { MODULE_METADATA } from '@nestjs/common/constants';
import { AuthorizationModule } from 'src/identity/authorization/authorization.module';
import { CatalogImportV2Module } from '../catalog-import-v2.module';

describe('CatalogImportV2Module dependency wiring', () => {
  it('imports the authorization module that resolves the auth guards', () => {
    const imports = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      CatalogImportV2Module,
    ) as unknown[];
    expect(imports).toContain(AuthorizationModule);
  });
});
