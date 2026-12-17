import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { AppModule } from '../../../app.module';
import { Disc } from '../../../catalog/discs/entities/disc.entity';
import { AwardGenre } from '../entities/award-genre.entity';
import { AwardGenreEdition } from '../entities/award-genre-edition.entity';
import { AwardGenreEditionDisc } from '../entities/award-genre-edition-disc.entity';
import { AwardsModule } from '../awards.module';

describe('AwardsModule composition', () => {
  it('registers Award and Disc repositories and is composed by AppModule', () => {
    const imports: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      AwardsModule,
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
      AwardGenre,
      AwardGenreEdition,
      AwardGenreEditionDisc,
      Disc,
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

    const appImports: unknown[] = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      AppModule,
    );
    expect(appImports).toContain(AwardsModule);
  });
});
