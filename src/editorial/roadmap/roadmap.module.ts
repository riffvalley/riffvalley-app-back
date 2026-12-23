import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthorizationModule } from '../../identity/authorization/authorization.module';
import { RoadmapLabel } from './entities/roadmap-label.entity';
import { RoadmapObjective } from './entities/roadmap-objective.entity';
import { RoadmapVersion } from './entities/roadmap-version.entity';
import { RoadmapYear } from './entities/roadmap-year.entity';
import { RoadmapController } from './roadmap.controller';
import { RoadmapLabelService } from './roadmap-label.service';
import { RoadmapService } from './roadmap.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      RoadmapYear,
      RoadmapVersion,
      RoadmapObjective,
      RoadmapLabel,
    ]),
    AuthorizationModule,
  ],
  controllers: [RoadmapController],
  providers: [RoadmapService, RoadmapLabelService],
})
export class RoadmapModule {}
