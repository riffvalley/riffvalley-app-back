import { ConflictException, NotFoundException } from '@nestjs/common';
import { User } from 'src/identity/auth/entities/user.entity';
import {
  CatalogImportNotFoundError,
  CatalogImportRowConflictError,
  CatalogImportsService,
  CatalogImportTransitionError,
} from '../../persistence/catalog-imports.service';
import { CatalogImportsV2Controller } from '../catalog-imports-v2.controller';
import { ImportValidationService } from '../import-validation.service';
import { CreateCatalogImportDto } from '../dto/create-import.dto';

function createController() {
  const importsService = {
    createImport: jest.fn(),
    addRows: jest.fn(),
    editRow: jest.fn(),
    getRow: jest.fn(),
    getImport: jest.fn(),
    listRows: jest.fn(),
  };
  const validationService = { validateImport: jest.fn() };
  const controller = new CatalogImportsV2Controller(
    importsService as never as CatalogImportsService,
    validationService as never as ImportValidationService,
  );
  return { controller, importsService, validationService };
}

const user = { id: 'owner-1' } as User;

describe('CatalogImportsV2Controller', () => {
  it('creates imports scoped to the authenticated user', async () => {
    const { controller, importsService } = createController();
    importsService.createImport.mockResolvedValue({ id: 'import-1' });
    const dto = new CreateCatalogImportDto();
    dto.source = 'manual';

    const result = await controller.createImport(dto, user);

    expect(importsService.createImport).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: 'owner-1', source: 'manual' }),
    );
    expect(result).toEqual({ data: { id: 'import-1' } });
  });

  it('maps missing imports to 404 and state conflicts to 409', async () => {
    const { controller, importsService } = createController();
    importsService.getImport.mockRejectedValue(
      new CatalogImportNotFoundError('nope'),
    );
    importsService.addRows.mockRejectedValue(
      new CatalogImportRowConflictError('client-a', 'row-a'),
    );

    await expect(controller.getImport('import-1', user)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      controller.addRows('import-1', { rows: [] } as never, user),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('maps invalid transitions to 409', async () => {
    const { controller, validationService } = createController();
    validationService.validateImport.mockRejectedValue(
      new CatalogImportTransitionError('Only draft imports can be validated'),
    );

    await expect(
      controller.validateImport('import-1', user),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns rows with stable pagination metadata', async () => {
    const { controller, importsService } = createController();
    importsService.listRows.mockResolvedValue([{ id: 'row-1' }]);
    importsService.getImport.mockResolvedValue({
      progress: { total: 1000 },
    });

    const result = await controller.listRows(
      'import-1',
      { limit: 200, offset: 200 },
      user,
    );

    expect(importsService.listRows).toHaveBeenCalledWith(
      'import-1',
      'owner-1',
      expect.objectContaining({ limit: 200, offset: 200 }),
    );
    expect(result).toEqual({
      data: [{ id: 'row-1' }],
      pagination: { total: 1000, limit: 200, offset: 200 },
    });
  });
});
