import { Module } from '@nestjs/common';
import { ArtistsModule } from '../catalog/artists/artists.module';
import { CatalogImportModule } from '../catalog/import/catalog-import.module';
import { ImportRowReceiptsModule } from '../catalog/import/receipts/import-row-receipts.module';
import { ToursModule } from '../catalog/tours/tours.module';
import { VenuesModule } from '../catalog/venues/venues.module';
import { AuthorizationModule } from '../identity/authorization/authorization.module';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';
import { MaterializeBatchService } from './materialize-batch.service';

@Module({
  imports: [
    ArtistsModule,
    ToursModule,
    VenuesModule,
    CatalogImportModule,
    ImportRowReceiptsModule,
    AuthorizationModule,
  ],
  controllers: [ImportsController],
  providers: [ImportsService, MaterializeBatchService],
  exports: [ImportsService, MaterializeBatchService],
})
export class ImportsModule {}
