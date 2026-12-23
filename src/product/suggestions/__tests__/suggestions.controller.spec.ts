import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { META_MINIMUM_ROLE } from 'src/identity/auth/decorators/role-protected.decorator';
import { UserRoleGuard } from 'src/identity/auth/guards/user-role/user-role.guard';
import {
  roleMeetsMinimum,
  ValidRoles,
} from 'src/identity/auth/interfaces/valid-roles';
import { SuggestionsController } from '../suggestions.controller';
import { SuggestionsService } from '../suggestions.service';
import { User } from '../../../identity/auth/entities/user.entity';
import { InternalArea } from '../../audience/internal-area';
import { SuggestionStatus } from '../entities/suggestion.entity';
import { InternalSuggestionQueryDto } from '../dto/internal-suggestion-query.dto';

const isUnknownArray = (value: unknown): value is readonly unknown[] =>
  Array.isArray(value);

describe('SuggestionsController authorization metadata', () => {
  const handler = (method: keyof typeof SuggestionsController.prototype) =>
    SuggestionsController.prototype[method];

  it('restricts all submissions and management endpoints to superadmin', () => {
    const roleProtectedRoutes = [
      ['findAll', 'GET', '/'],
      ['findAllInternal', 'GET', 'internal'],
      ['createPublicVersionItem', 'POST', ':id/version-item/public'],
      ['createInternalVersionItem', 'POST', ':id/version-item/internal'],
      ['findOne', 'GET', ':id'],
      ['update', 'PATCH', ':id'],
      ['setInProgress', 'PATCH', ':id/progress'],
      ['reject', 'PATCH', ':id/reject'],
      ['markDone', 'PATCH', ':id/done'],
      ['markRead', 'PATCH', ':id/read'],
      ['remove', 'DELETE', ':id'],
    ] as const;

    expect(Reflect.getMetadata(PATH_METADATA, SuggestionsController)).toBe(
      'suggestions',
    );
    for (const [methodName, httpMethod, path] of roleProtectedRoutes) {
      const routeHandler = handler(methodName);
      expect(Reflect.getMetadata(METHOD_METADATA, routeHandler)).toBe(
        { GET: 0, POST: 1, PATCH: 4, DELETE: 3 }[httpMethod],
      );
      expect(Reflect.getMetadata(PATH_METADATA, routeHandler)).toBe(path);
      const minimumRole = Reflect.getMetadata(META_MINIMUM_ROLE, routeHandler);
      expect(minimumRole).toBe(ValidRoles.superadmin);
      expect(roleMeetsMinimum(ValidRoles.user, minimumRole)).toBe(false);
      expect(roleMeetsMinimum(ValidRoles.collaborator, minimumRole)).toBe(
        false,
      );
      expect(roleMeetsMinimum(ValidRoles.riffvalley, minimumRole)).toBe(false);
      expect(roleMeetsMinimum(ValidRoles.superadmin, minimumRole)).toBe(true);
      const guards: unknown = Reflect.getMetadata(
        GUARDS_METADATA,
        routeHandler,
      );
      expect(guards).toHaveLength(2);
      expect(guards).toContain(UserRoleGuard);
    }
  });

  it('keeps create and own-submission listing available to any authenticated role', () => {
    const authenticatedRoutes = [
      ['create', 'POST', '/'],
      ['findMine', 'GET', 'my'],
    ] as const;

    for (const [methodName, httpMethod, path] of authenticatedRoutes) {
      const routeHandler = handler(methodName);
      expect(Reflect.getMetadata(METHOD_METADATA, routeHandler)).toBe(
        { GET: 0, POST: 1, PATCH: 4 }[httpMethod],
      );
      expect(Reflect.getMetadata(PATH_METADATA, routeHandler)).toBe(path);
      expect(
        Reflect.getMetadata(META_MINIMUM_ROLE, routeHandler),
      ).toBeUndefined();
      const guards: unknown = Reflect.getMetadata(
        GUARDS_METADATA,
        routeHandler,
      );
      if (!isUnknownArray(guards)) {
        throw new Error('Expected guard metadata to be an array');
      }
      expect(guards).toHaveLength(2);
      expect(guards).toContain(UserRoleGuard);
      expect(roleMeetsMinimum(ValidRoles.user, ValidRoles.user)).toBe(true);
      expect(roleMeetsMinimum(ValidRoles.collaborator, ValidRoles.user)).toBe(
        true,
      );
      expect(roleMeetsMinimum(ValidRoles.riffvalley, ValidRoles.user)).toBe(
        true,
      );
      expect(roleMeetsMinimum(ValidRoles.superadmin, ValidRoles.user)).toBe(
        true,
      );
    }
  });

  it('restricts own internal queries to riffvalley and superadmin', () => {
    const routeHandler = handler('findMineInternal');
    expect(Reflect.getMetadata(METHOD_METADATA, routeHandler)).toBe(0);
    expect(Reflect.getMetadata(PATH_METADATA, routeHandler)).toBe(
      'internal/my',
    );
    const minimumRole = Reflect.getMetadata(META_MINIMUM_ROLE, routeHandler);
    expect(minimumRole).toBe(ValidRoles.riffvalley);
    expect(roleMeetsMinimum(ValidRoles.user, minimumRole)).toBe(false);
    expect(roleMeetsMinimum(ValidRoles.collaborator, minimumRole)).toBe(false);
    expect(roleMeetsMinimum(ValidRoles.riffvalley, minimumRole)).toBe(true);
    expect(roleMeetsMinimum(ValidRoles.superadmin, minimumRole)).toBe(true);
    const guards: unknown = Reflect.getMetadata(GUARDS_METADATA, routeHandler);
    expect(guards).toHaveLength(2);
    expect(guards).toContain(UserRoleGuard);
  });

  it('protects internal report creation from user and collaborator roles', () => {
    const routeHandler = handler('createInternal');
    expect(Reflect.getMetadata(METHOD_METADATA, routeHandler)).toBe(1);
    expect(Reflect.getMetadata(PATH_METADATA, routeHandler)).toBe('internal');
    const minimumRole = Reflect.getMetadata(META_MINIMUM_ROLE, routeHandler);
    expect(minimumRole).toBe(ValidRoles.riffvalley);
    expect(roleMeetsMinimum(ValidRoles.user, minimumRole)).toBe(false);
    expect(roleMeetsMinimum(ValidRoles.collaborator, minimumRole)).toBe(false);
    expect(roleMeetsMinimum(ValidRoles.riffvalley, minimumRole)).toBe(true);
    expect(roleMeetsMinimum(ValidRoles.superadmin, minimumRole)).toBe(true);
    const guards: unknown = Reflect.getMetadata(GUARDS_METADATA, routeHandler);
    expect(guards).toContain(UserRoleGuard);
  });
});

describe('SuggestionsController internal query handlers', () => {
  it('passes the authenticated identity to the own internal query', async () => {
    const user = Object.assign(new User(), { id: 'editor-1' });
    const filters: InternalSuggestionQueryDto = {
      internalArea: InternalArea.WIKI,
    };
    const result = { data: [], counts: {} };
    const serviceMock = {
      findInternalByUser: jest.fn().mockResolvedValue(result),
    };
    const service = Object.assign(
      Object.create(SuggestionsService.prototype) as SuggestionsService,
      serviceMock,
    );
    const controller = new SuggestionsController(
      service,
      Object.create(
        null,
      ) as import('../../versions/versions.service').VersionsService,
    );

    await expect(controller.findMineInternal(user, filters)).resolves.toBe(
      result,
    );
    expect(serviceMock.findInternalByUser).toHaveBeenCalledWith(user, filters);
  });

  it('delegates the administrative internal query without an author filter', async () => {
    const filters: InternalSuggestionQueryDto = {
      status: SuggestionStatus.DONE,
    };
    const result = { data: [], counts: {} };
    const serviceMock = {
      findAllInternal: jest.fn().mockResolvedValue(result),
    };
    const service = Object.assign(
      Object.create(SuggestionsService.prototype) as SuggestionsService,
      serviceMock,
    );
    const controller = new SuggestionsController(
      service,
      Object.create(
        null,
      ) as import('../../versions/versions.service').VersionsService,
    );

    await expect(controller.findAllInternal(filters)).resolves.toBe(result);
    expect(serviceMock.findAllInternal).toHaveBeenCalledWith(filters);
  });
});
