import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthorizationModule } from '../../identity/authorization/authorization.module';
import { Disc } from '../../catalog/discs/entities/disc.entity';
import { CloudflareR2IntegrationModule } from '../../integrations/cloudflare-r2-integration/cloudflare-r2-integration.module';
import { Top } from './entities/top.entity';
import { TopsController } from './tops.controller';
import { TopsService } from './tops.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Top, Disc]),
    AuthorizationModule,
    CloudflareR2IntegrationModule,
  ],
  controllers: [TopsController],
  providers: [TopsService],
})
export class TopsModule {}
