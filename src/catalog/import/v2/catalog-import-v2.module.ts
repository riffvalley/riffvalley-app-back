import { Module } from '@nestjs/common';
import { CatalogImportPersistenceModule } from '../persistence/catalog-import-persistence.module';
import { CatalogImportsV2Controller } from './catalog-imports-v2.controller';
import { ImportValidationService } from './import-validation.service';

@Module({
  imports: [CatalogImportPersistenceModule],
  controllers: [CatalogImportsV2Controller],
  providers: [ImportValidationService],
  exports: [ImportValidationService],
})
export class CatalogImportV2Module {}
