import { Module } from '@nestjs/common';
import { ArtistsModule } from '../catalog/artists/artists.module';
import { ToursModule } from '../catalog/tours/tours.module';
import { VenuesModule } from '../catalog/venues/venues.module';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';

@Module({
  imports: [ArtistsModule, ToursModule, VenuesModule],
  controllers: [ImportsController],
  providers: [ImportsService],
  exports: [ImportsService],
})
export class ImportsModule {}
