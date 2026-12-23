import { MODULE_METADATA } from '@nestjs/common/constants';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { AppModule } from '../../../app.module';
import { AuthorizationModule } from '../../../identity/authorization/authorization.module';
import { RoadmapLabel } from '../entities/roadmap-label.entity';
import { RoadmapObjective } from '../entities/roadmap-objective.entity';
import { RoadmapVersion } from '../entities/roadmap-version.entity';
import { RoadmapYear } from '../entities/roadmap-year.entity';
import { RoadmapLabelService } from '../roadmap-label.service';
import { RoadmapModule } from '../roadmap.module';
import { RoadmapService } from '../roadmap.service';

describe('RoadmapModule composition', () => {
  it('registers all roadmap repositories, services, authorization, and AppModule composition', () => {
    const imports: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      RoadmapModule,
    );
    const providers: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      RoadmapModule,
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

    for (const entity of [
      RoadmapYear,
      RoadmapVersion,
      RoadmapObjective,
      RoadmapLabel,
    ]) {
      expect(
        featureProviders.some(
          (provider: unknown) =>
            typeof provider === 'object' &&
            provider !== null &&
            'provide' in provider &&
            provider.provide === getRepositoryToken(entity),
        ),
      ).toBe(true);
    }

    expect(imports).toContain(AuthorizationModule);
    expect(providers).toEqual(
      expect.arrayContaining([RoadmapService, RoadmapLabelService]),
    );

    const appImports: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      AppModule,
    );
    expect(appImports).toContain(RoadmapModule);
  });
});
