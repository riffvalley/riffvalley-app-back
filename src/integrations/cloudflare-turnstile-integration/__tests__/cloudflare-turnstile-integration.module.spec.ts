import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { CloudflareTurnstileIntegrationModule } from '../cloudflare-turnstile-integration.module';
import { CloudflareTurnstileService } from '../cloudflare-turnstile.service';

describe('CloudflareTurnstileIntegrationModule', () => {
  it('provides and exports the Turnstile verification service', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [CloudflareTurnstileIntegrationModule],
    })
      .overrideProvider(ConfigService)
      .useValue({ get: jest.fn() })
      .compile();

    expect(moduleRef.get(CloudflareTurnstileService)).toBeInstanceOf(
      CloudflareTurnstileService,
    );
    expect(
      Reflect.getMetadata(
        MODULE_METADATA.EXPORTS,
        CloudflareTurnstileIntegrationModule,
      ),
    ).toEqual([CloudflareTurnstileService]);

    await moduleRef.close();
  });
});
