import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AsyncJobsService } from './async-jobs.service';
import { AsyncJobHandlerRegistry } from './registry/async-job-handler-registry.service';
import { AsyncJobsWorker } from './workers/async-jobs.worker';

@Module({
  imports: [ConfigModule],
  providers: [AsyncJobsService, AsyncJobHandlerRegistry, AsyncJobsWorker],
  exports: [AsyncJobsService, AsyncJobHandlerRegistry],
})
export class AsyncJobsModule {}
