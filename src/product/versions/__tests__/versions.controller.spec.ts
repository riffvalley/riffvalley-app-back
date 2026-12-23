import { Test, TestingModule } from '@nestjs/testing';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { PassportModule } from '@nestjs/passport';
import { UserRoleGuard } from '../../../identity/auth/guards/user-role/user-role.guard';
import { META_MINIMUM_ROLE } from '../../../identity/authorization/decorators/role-protected.decorator';
import {
  roleMeetsMinimum,
  ValidRoles,
} from '../../../identity/authorization/interfaces/valid-roles';
import { VersionsController } from '../versions.controller';
import { VersionsService } from '../versions.service';

type VersionsControllerService = Pick<
  VersionsService,
  | 'create'
  | 'listIndependentItems'
  | 'listCurrentVersionItems'
  | 'listInternalItems'
  | 'createItem'
  | 'createInternalItem'
  | 'updateItem'
  | 'updateInternalItem'
  | 'removeItem'
  | 'removeInternalItem'
  | 'findPublic'
  | 'findDevStatus'
  | 'findLatestDraft'
  | 'findProductionPaginated'
  | 'findLatestProductionVersion'
  | 'findAll'
  | 'findOne'
  | 'update'
  | 'remove'
  | 'listItems'
  | 'setActive'
>;

describe('VersionsController', () => {
  let controller: VersionsController;

  beforeEach(async () => {
    const versionsServiceMock: jest.Mocked<VersionsControllerService> = {
      create: jest.fn(),
      listIndependentItems: jest.fn(),
      listCurrentVersionItems: jest.fn(),
      listInternalItems: jest.fn(),
      createItem: jest.fn(),
      createInternalItem: jest.fn(),
      updateItem: jest.fn(),
      updateInternalItem: jest.fn(),
      removeItem: jest.fn(),
      removeInternalItem: jest.fn(),
      findPublic: jest.fn(),
      findDevStatus: jest.fn(),
      findLatestDraft: jest.fn(),
      findProductionPaginated: jest.fn(),
      findLatestProductionVersion: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      listItems: jest.fn(),
      setActive: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [VersionsController],
      providers: [{ provide: VersionsService, useValue: versionsServiceMock }],
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
    })
      .overrideGuard(UserRoleGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<VersionsController>(VersionsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('requires superadmin for every operational and administrative route', () => {
    const protectedRoutes = [
      ['create', 'POST', '/'],
      ['listIndependentItems', 'GET', 'items'],
      ['listCurrentVersionItems', 'GET', 'current/items'],
      ['listInternalItems', 'GET', 'internal/items'],
      ['createIndependentItem', 'POST', 'items'],
      ['createInternalItem', 'POST', 'internal/items'],
      ['updateIndependentItem', 'PATCH', 'items/:itemId'],
      ['updateInternalItem', 'PATCH', 'internal/items/:itemId'],
      ['removeInternalItem', 'DELETE', 'internal/items/:itemId'],
      ['removeIndependentItem', 'DELETE', 'items/:itemId'],
      ['findDevStatus', 'GET', 'dev'],
      ['findLatestDraft', 'GET', 'draft/latest'],
      ['findAll', 'GET', '/'],
      ['findOne', 'GET', ':id'],
      ['update', 'PATCH', ':id'],
      ['remove', 'DELETE', ':id'],
      ['listItems', 'GET', ':versionId/items'],
      ['createItem', 'POST', ':versionId/items'],
      ['updateItem', 'PATCH', ':versionId/items/:itemId'],
      ['removeItem', 'DELETE', ':versionId/items/:itemId'],
      ['setActive', 'PATCH', ':id/active'],
    ] as const;
    const getHandler = (
      methodName: keyof typeof VersionsController.prototype,
    ) => VersionsController.prototype[methodName];

    expect(Reflect.getMetadata(PATH_METADATA, VersionsController)).toBe(
      'versions',
    );
    for (const [methodName, httpMethod, path] of protectedRoutes) {
      const routeHandler = getHandler(methodName);
      expect(Reflect.getMetadata(METHOD_METADATA, routeHandler)).toBe(
        { GET: 0, POST: 1, PATCH: 4, DELETE: 3 }[httpMethod],
      );
      expect(Reflect.getMetadata(PATH_METADATA, routeHandler)).toBe(path);
      expect(Reflect.getMetadata(META_MINIMUM_ROLE, routeHandler)).toBe(
        ValidRoles.superadmin,
      );
      const guards: unknown = Reflect.getMetadata(
        GUARDS_METADATA,
        routeHandler,
      );
      expect(guards).toHaveLength(2);
      expect(guards).toContain(UserRoleGuard);
      expect(roleMeetsMinimum(ValidRoles.user, ValidRoles.superadmin)).toBe(
        false,
      );
      expect(
        roleMeetsMinimum(ValidRoles.collaborator, ValidRoles.superadmin),
      ).toBe(false);
      expect(
        roleMeetsMinimum(ValidRoles.riffvalley, ValidRoles.superadmin),
      ).toBe(false);
      expect(
        roleMeetsMinimum(ValidRoles.superadmin, ValidRoles.superadmin),
      ).toBe(true);
    }
  });

  it('keeps only the documented production reads public', () => {
    const publicRoutes = [
      ['findPublic', 'public'],
      ['findProductionPaginated', 'production/paginated'],
      ['findLatestProductionVersion', 'production/latest'],
    ] as const;
    const getHandler = (
      methodName: keyof typeof VersionsController.prototype,
    ) => VersionsController.prototype[methodName];

    for (const [methodName, path] of publicRoutes) {
      const routeHandler = getHandler(methodName);
      expect(Reflect.getMetadata(METHOD_METADATA, routeHandler)).toBe(0);
      expect(Reflect.getMetadata(PATH_METADATA, routeHandler)).toBe(path);
      expect(
        Reflect.getMetadata(GUARDS_METADATA, routeHandler),
      ).toBeUndefined();
    }
  });
});
