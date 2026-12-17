import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Disc } from '../../catalog/discs/entities/disc.entity';
import { AwardGenre } from './entities/award-genre.entity';
import { AwardGenreEdition } from './entities/award-genre-edition.entity';
import { AwardGenreEditionDisc } from './entities/award-genre-edition-disc.entity';
import { AuthorizationModule } from '../../identity/authorization/authorization.module';
import { AwardsController } from './awards.controller';
import { AwardsService } from './awards.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      AwardGenre,
      AwardGenreEdition,
      AwardGenreEditionDisc,
      Disc,
    ]),
    AuthorizationModule,
  ],
  controllers: [AwardsController],
  providers: [AwardsService],
})
export class AwardsModule {}
