import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WinstonModule } from 'nest-winston';
import { AppModule } from '../app.module';
import { winstonConfig } from '../winston.config';

/**
 * Dedicated Heroku `worker` dyno for async jobs (V2 catalog imports,
 * geography runs and any other registered AsyncJobs handler).
 *
 * Unlike `main.ts` this entrypoint never binds an HTTP port: it keeps the
 * Nest application context alive so `AsyncJobsWorker` (started through
 * `onModuleInit` when `ASYNC_JOBS_WORKER_ENABLED` is not `false`) polls
 * PostgreSQL until the dyno is scaled to zero or receives SIGTERM.
 * Procfile: `worker: DISABLE_SCHEDULED_TASKS=true node dist/worker/import-worker`.
 */
async function bootstrap() {
  process.env['ASYNC_JOBS_WORKER_ENABLED'] ??= 'true';

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: WinstonModule.createLogger(winstonConfig),
  });
  app.enableShutdownHooks();

  const logger = new Logger('ImportWorker');
  logger.log(
    'Import worker context ready; async jobs are claimed from PostgreSQL',
  );
}

void bootstrap();
