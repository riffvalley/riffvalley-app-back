import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { AppModule } from '../../../app.module';
import { CloudflareR2IntegrationModule } from '../../../integrations/cloudflare-r2-integration/cloudflare-r2-integration.module';
import { Top } from '../entities/top.entity';
import { TopsModule } from '../tops.module';

describe('TopsModule composition', () => {
  it('registers the Top repository and is composed by AppModule', () => {
    const imports: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      TopsModule,
    );
    const typeOrmFeature = imports.find(
      (module: unknown) =>
        typeof module === 'object' &&
        module !== null &&
        'module' in module &&
        module.module === TypeOrmModule,
    );
    const featureProviders =
      typeof typeOrmFeature === 'object' &&
      typeOrmFeature !== null &&
      'providers' in typeOrmFeature &&
      Array.isArray(typeOrmFeature.providers)
        ? typeOrmFeature.providers
        : [];

    expect(
      featureProviders.some(
        (provider: unknown) =>
          typeof provider === 'object' &&
          provider !== null &&
          'provide' in provider &&
          provider.provide === getRepositoryToken(Top),
      ),
    ).toBe(true);

    const appImports: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      AppModule,
    );
    expect(appImports).toContain(TopsModule);
    expect(imports).toContain(CloudflareR2IntegrationModule);
  });
});
