import { Module } from '@nestjs/common';
import { CatalogImportsService } from './catalog-imports.service';

@Module({
  providers: [CatalogImportsService],
  exports: [CatalogImportsService],
})
export class CatalogImportPersistenceModule {}
