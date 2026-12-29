import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AsyncJobsModule } from 'src/async-jobs/async-jobs.module';
import { AuthorizationModule } from 'src/identity/authorization/authorization.module';
import { CatalogImportPersistenceModule } from '../persistence/catalog-import-persistence.module';
import { ImportRowReceiptsModule } from '../receipts/import-row-receipts.module';
import { CatalogImportsV2Controller } from './catalog-imports-v2.controller';
import { ImportValidationService } from './import-validation.service';
import { CatalogImportExecutionService } from './execution/catalog-import-execution.service';
import { CatalogImportExecutionHandler } from './execution/catalog-import-execution.handler';
import { CatalogImportGeoService } from './geography/catalog-import-geo.service';
import { CatalogImportGeoHandler } from './geography/catalog-import-geo.handler';
import { CatalogImportManagementService } from './management/catalog-import-management.service';
import { CatalogImportMetricsService } from './metrics/catalog-import-metrics.service';
import { HerokuApiClient } from './heroku/heroku-api-client.service';
import { ImportWorkerAutoscaler } from './heroku/import-worker-autoscaler.service';
import { ImportWorkerScaler } from './heroku/import-worker-scaler.service';
import { NominatimGeocoderService } from 'src/catalog/venues/localities/nominatim-geocoder.service';

@Module({
  imports: [
    ConfigModule,
    AuthorizationModule,
    CatalogImportPersistenceModule,
    AsyncJobsModule,
    ImportRowReceiptsModule,
  ],
  controllers: [CatalogImportsV2Controller],
  providers: [
    ImportValidationService,
    CatalogImportExecutionService,
    CatalogImportExecutionHandler,
    CatalogImportGeoService,
    CatalogImportGeoHandler,
    CatalogImportManagementService,
    CatalogImportMetricsService,
    HerokuApiClient,
    ImportWorkerScaler,
    ImportWorkerAutoscaler,
    NominatimGeocoderService,
  ],
  exports: [
    ImportValidationService,
    CatalogImportExecutionService,
    CatalogImportGeoService,
    CatalogImportManagementService,
    CatalogImportMetricsService,
    ImportWorkerScaler,
  ],
})
export class CatalogImportV2Module {}
