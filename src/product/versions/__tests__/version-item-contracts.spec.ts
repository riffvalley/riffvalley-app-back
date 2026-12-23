import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Audience } from '../../audience/audience';
import { InternalArea } from '../../audience/internal-area';
import { CreateInternalVersionItemDto } from '../dto/create-internal-version-item.dto';
import { CreateVersionItemDto } from '../dto/create-version-item.dto';
import { CreateVersionItemFromSuggestionDto } from '../dto/create-version-item-from-suggestion.dto';
import { UpdateInternalVersionItemDto } from '../dto/update-internal-version-item.dto';
import { UpdateVersionItemDto } from '../dto/update-version-item.dto';
import { Priority } from '../entities/version-item.entity';

async function validatePayload<T extends object>(
  dto: new () => T,
  payload: Record<string, unknown>,
) {
  return validate(plainToInstance(dto, payload), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
}

describe('VersionItem administrative contracts', () => {
  it('accepts branchless public backlog and development items with supported priorities', async () => {
    for (const payload of [
      {
        type: 'feat',
        description: 'Backlog item',
        priority: Priority.HIGH,
      },
      {
        type: 'fix',
        description: 'Development item',
        priority: Priority.LOW,
        state: 'todo',
      },
    ]) {
      await expect(
        validatePayload(CreateVersionItemDto, payload),
      ).resolves.toHaveLength(0);
    }
  });

  it('extends public item validation with an optional UUID version for report creation', async () => {
    const basePayload = {
      type: 'feat',
      description: 'Created from a public report',
    };

    await expect(
      validatePayload(CreateVersionItemFromSuggestionDto, basePayload),
    ).resolves.toHaveLength(0);
    await expect(
      validatePayload(CreateVersionItemFromSuggestionDto, {
        ...basePayload,
        versionId: '00000000-0000-4000-8000-000000000001',
      }),
    ).resolves.toHaveLength(0);

    const errors = await validatePayload(CreateVersionItemFromSuggestionDto, {
      ...basePayload,
      versionId: 'not-a-uuid',
    });
    expect(errors.map((error) => error.property)).toContain('versionId');
  });

  it('allows the historical suggestion value through the update contract', async () => {
    const errors = await validatePayload(UpdateVersionItemDto, {
      priority: Priority.SUGGESTION,
    });

    expect(errors).toHaveLength(0);
  });

  it('rejects suggestion priority for newly created public items', async () => {
    const errors = await validatePayload(CreateVersionItemDto, {
      type: 'feat',
      description: 'New items cannot use the historical priority',
      priority: Priority.SUGGESTION,
    });

    expect(errors.map((error) => error.property)).toContain('priority');
  });

  it('rejects audience and internal area in public item create and update payloads', async () => {
    const createErrors = await validatePayload(CreateVersionItemDto, {
      type: 'feat',
      description: 'Attempt to create internal item through public route',
      audience: Audience.INTERNAL,
      internalArea: InternalArea.WIKI,
    });
    const updateErrors = await validatePayload(UpdateVersionItemDto, {
      audience: Audience.INTERNAL,
      internalArea: InternalArea.WIKI,
    });

    expect(createErrors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['audience', 'internalArea']),
    );
    expect(updateErrors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['audience', 'internalArea']),
    );
  });

  it('validates internal areas, priority, optional branch, assignees and version', async () => {
    const validErrors = await validatePayload(CreateInternalVersionItemDto, {
      type: 'docs',
      description: 'Internal work',
      internalArea: InternalArea.WIKI,
      priority: Priority.MEDIUM,
      backUserId: '00000000-0000-4000-8000-000000000001',
      versionId: '00000000-0000-4000-8000-000000000002',
    });
    const invalidErrors = await validatePayload(CreateInternalVersionItemDto, {
      type: 'docs',
      description: 'Invalid internal work',
      audience: Audience.PUBLIC,
      internalArea: 'not-an-area',
      priority: Priority.SUGGESTION,
    });

    expect(validErrors).toHaveLength(0);
    expect(invalidErrors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['audience', 'internalArea', 'priority']),
    );
  });

  it('rejects attempts to mutate audience and state through internal updates', async () => {
    const errors = await validatePayload(UpdateInternalVersionItemDto, {
      audience: Audience.PUBLIC,
    });

    expect(errors.map((error) => error.property)).toEqual(['audience']);
  });

  it('accepts only the three internal states and rejects the public in_review state', async () => {
    for (const state of ['todo', 'in_progress', 'done']) {
      await expect(
        validatePayload(UpdateInternalVersionItemDto, { state }),
      ).resolves.toHaveLength(0);
    }

    const errors = await validatePayload(UpdateInternalVersionItemDto, {
      state: 'in_review',
    });
    expect(errors.map((error) => error.property)).toContain('state');
  });
});
