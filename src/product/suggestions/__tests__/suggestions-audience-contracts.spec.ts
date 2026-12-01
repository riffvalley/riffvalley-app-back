import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateInternalSuggestionDto } from '../dto/create-internal-suggestion.dto';
import { InternalSuggestionQueryDto } from '../dto/internal-suggestion-query.dto';
import { CreateSuggestionDto } from '../dto/create-suggestion.dto';
import { UpdateSuggestionDto } from '../dto/update-suggestion.dto';
import { CreateVersionItemDto } from '../../versions/dto/create-version-item.dto';
import { UpdateVersionItemDto } from '../../versions/dto/update-version-item.dto';
import { CreateInternalVersionItemDto } from '../../versions/dto/create-internal-version-item.dto';

describe('Suggestion and VersionItem audience contracts', () => {
  const validatePayload = async <T extends object>(
    dto: new () => T,
    payload: Record<string, unknown>,
  ) =>
    validate(plainToInstance(dto, payload), {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

  it('keeps audience server-selected for public suggestion creation', async () => {
    const errors = await validatePayload(CreateSuggestionDto, {
      title: 'Public report',
      description: 'Public description',
      audience: 'internal',
      internalArea: 'wiki',
    });

    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['audience', 'internalArea']),
    );
  });

  it('rejects unknown audience and public category fields in internal report creation', async () => {
    const errors = await validatePayload(CreateInternalSuggestionDto, {
      title: 'Internal report',
      description: 'Internal description',
      audience: 'other',
      category: 'events',
    });

    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['audience', 'category']),
    );
  });

  it('rejects invalid internal areas and invalid public categories', async () => {
    const internalErrors = await validatePayload(CreateInternalSuggestionDto, {
      title: 'Internal report',
      description: 'Internal description',
      internalArea: 'unknown',
    });
    const publicErrors = await validatePayload(CreateSuggestionDto, {
      title: 'Public report',
      description: 'Public description',
      category: 'wiki',
    });

    expect(internalErrors.map((error) => error.property)).toContain(
      'internalArea',
    );
    expect(publicErrors.map((error) => error.property)).toContain('category');
  });

  it('accepts internal filters and rejects client-selected identity or audience', async () => {
    const validErrors = await validatePayload(InternalSuggestionQueryDto, {
      type: 'bug',
      status: 'done',
      internalArea: 'wiki',
    });
    const forbiddenErrors = await validatePayload(InternalSuggestionQueryDto, {
      userId: 'another-editor',
      audience: 'public',
      category: 'events',
    });

    expect(validErrors).toHaveLength(0);
    expect(forbiddenErrors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['userId', 'audience', 'category']),
    );
  });

  it('rejects audience and internal area in generic VersionItem contracts', async () => {
    const errors = await validatePayload(CreateVersionItemDto, {
      type: 'feat',
      description: 'Public item',
      branch: 'feat/public-item',
      audience: 'internal',
      internalArea: 'wiki',
    });

    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['audience', 'internalArea']),
    );
  });

  it('validates the internal VersionItem area without accepting audience or public category fields', async () => {
    const validErrors = await validatePayload(CreateInternalVersionItemDto, {
      type: 'feat',
      description: 'Internal task',
      internalArea: 'wiki',
    });
    const invalidErrors = await validatePayload(CreateInternalVersionItemDto, {
      type: 'feat',
      description: 'Internal task',
      internalArea: 'unknown',
    });
    const forbiddenErrors = await validatePayload(
      CreateInternalVersionItemDto,
      {
        type: 'feat',
        description: 'Internal task',
        audience: 'public',
        category: 'events',
      },
    );

    expect(validErrors).toHaveLength(0);
    expect(invalidErrors.map((error) => error.property)).toContain(
      'internalArea',
    );
    expect(forbiddenErrors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['audience', 'category']),
    );
  });

  it('rejects audience and area changes in generic VersionItem updates', async () => {
    const errors = await validatePayload(UpdateVersionItemDto, {
      audience: 'internal',
      internalArea: 'wiki',
    });

    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['audience', 'internalArea']),
    );
  });

  it('rejects audience changes in generic Suggestion updates', async () => {
    const errors = await validatePayload(UpdateSuggestionDto, {
      audience: 'internal',
    });

    expect(errors.map((error) => error.property)).toContain('audience');
  });
});
