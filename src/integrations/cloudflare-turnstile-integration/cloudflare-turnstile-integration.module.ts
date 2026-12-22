import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CloudflareTurnstileService } from './cloudflare-turnstile.service';

@Module({
  imports: [ConfigModule],
  providers: [CloudflareTurnstileService],
  exports: [CloudflareTurnstileService],
})
export class CloudflareTurnstileIntegrationModule {}
