import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import * as request from 'supertest';
import { User } from '../../../identity/auth/entities/user.entity';
import { JwtPayload } from '../../../identity/auth/interfaces/jwt-payload.interface';
import { UsersService } from '../../../identity/users/users.service';
import { UserRoleGuard } from '../../../identity/authorization/guards/user-role/user-role.guard';
import { JwtStrategy } from '../../../identity/authorization/strategies/jwt.strategy';
import { ValidRoles } from '../../../identity/authorization/interfaces/valid-roles';
import { AwardsController } from '../awards.controller';
import { AwardsService } from '../awards.service';

const secret = 'awards-administration-http-test-secret';
const genreId = '00000000-0000-4000-8000-000000000001';
const editionId = '00000000-0000-4000-8000-000000000002';
const discId = '00000000-0000-4000-8000-000000000003';
const genreView = {
  id: genreId,
  title: 'Award',
  description: '',
  editions: [],
};
const editionView = {
  id: editionId,
  awardGenreId: genreId,
  year: 2026,
  isPublished: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  discs: [],
};

describe('Awards administrative HTTP authorization and validation', () => {
  const usersService = {
    findById: jest.fn<Promise<User | null>, [string]>(),
    findIdentityById: jest.fn<Promise<User | null>, [string]>(),
  };
  const awardsService = {
    findPublicGenres: jest.fn(),
    findPublicGenreEdition: jest.fn(),
    findAllGenres: jest.fn(),
    findGenre: jest.fn(),
    createGenre: jest.fn(),
    updateGenre: jest.fn(),
    removeGenre: jest.fn(),
    findEditions: jest.fn(),
    createEdition: jest.fn(),
    findEdition: jest.fn(),
    updateEdition: jest.fn(),
    removeEdition: jest.fn(),
    replaceEditionDiscs: jest.fn(),
  };
  let app: INestApplication;
  let moduleRef: TestingModule;
  let jwtService: JwtService;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret }),
      ],
      controllers: [AwardsController],
      providers: [
        JwtStrategy,
        UserRoleGuard,
        { provide: UsersService, useValue: usersService },
        { provide: ConfigService, useValue: { get: () => secret } },
        { provide: AwardsService, useValue: awardsService },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    jwtService = moduleRef.get(JwtService);
  });

  afterAll(async () => app?.close());

  beforeEach(() => {
    jest.clearAllMocks();
    usersService.findById.mockImplementation(async (id) =>
      userFor(id as ValidRoles),
    );
    usersService.findIdentityById.mockImplementation(async (id) =>
      userFor(id as ValidRoles),
    );
    awardsService.findAllGenres.mockResolvedValue([genreView]);
    awardsService.findPublicGenres.mockResolvedValue([]);
    awardsService.findPublicGenreEdition.mockResolvedValue({
      id: genreId,
      title: 'Award',
      description: '',
      year: 2026,
      discs: [],
    });
    awardsService.findGenre.mockResolvedValue(genreView);
    awardsService.createGenre.mockResolvedValue(genreView);
    awardsService.updateGenre.mockResolvedValue(genreView);
    awardsService.removeGenre.mockResolvedValue(undefined);
    awardsService.findEditions.mockResolvedValue([]);
    awardsService.createEdition.mockResolvedValue(editionView);
    awardsService.findEdition.mockResolvedValue(editionView);
    awardsService.updateEdition.mockResolvedValue(editionView);
    awardsService.removeEdition.mockResolvedValue(undefined);
    awardsService.replaceEditionDiscs.mockResolvedValue(editionView);
  });

  it('serves the public routes without authentication and keeps public projections explicit', async () => {
    const list = await request(app.getHttpServer())
      .get('/api/award-genres/public')
      .expect(200);
    expect(list.body).toEqual([]);
    expect(awardsService.findPublicGenres).toHaveBeenCalledTimes(1);

    const detail = await request(app.getHttpServer())
      .get(`/api/award-genres/public/${genreId}?year=2026`)
      .expect(200);
    expect(detail.body).toEqual({
      id: genreId,
      title: 'Award',
      description: '',
      year: 2026,
      discs: [],
    });
    expect(awardsService.findPublicGenreEdition).toHaveBeenCalledWith(
      genreId,
      2026,
    );
  });

  it('validates public UUID and required calendar year query', async () => {
    await request(app.getHttpServer())
      .get('/api/award-genres/public/not-a-uuid?year=2026')
      .expect(400);
    await request(app.getHttpServer())
      .get(`/api/award-genres/public/${genreId}`)
      .expect(400);

    for (const year of ['', '0', '10000', '2026.5', '2e3', 'abc']) {
      await request(app.getHttpServer())
        .get(`/api/award-genres/public/${genreId}?year=${year}`)
        .expect(400);
    }
  });

  it('requires riffvalley or a higher role for every administrative endpoint', async () => {
    const endpoints = [
      { method: 'get', path: '/api/award-genres' },
      {
        method: 'post',
        path: '/api/award-genres',
        body: { title: 'Award', description: '' },
      },
      { method: 'get', path: `/api/award-genres/${genreId}` },
      {
        method: 'patch',
        path: `/api/award-genres/${genreId}`,
        body: { title: 'Award 2' },
      },
      { method: 'delete', path: `/api/award-genres/${genreId}` },
      { method: 'get', path: `/api/award-genres/${genreId}/editions` },
      {
        method: 'post',
        path: `/api/award-genres/${genreId}/editions`,
        body: { year: 2026 },
      },
      {
        method: 'get',
        path: `/api/award-genres/${genreId}/editions/${editionId}`,
      },
      {
        method: 'patch',
        path: `/api/award-genres/${genreId}/editions/${editionId}`,
        body: { isPublished: false },
      },
      {
        method: 'put',
        path: `/api/award-genres/${genreId}/editions/${editionId}/discs`,
        body: { discIds: [discId] },
      },
      {
        method: 'delete',
        path: `/api/award-genres/${genreId}/editions/${editionId}`,
      },
    ] as const;

    for (const endpoint of endpoints) {
      await call(endpoint).expect(401);
      await call(endpoint, ValidRoles.user).expect(403);
      await call(endpoint, ValidRoles.collaborator).expect(403);
      const expectedStatus =
        endpoint.method === 'post'
          ? 201
          : endpoint.method === 'delete'
            ? 204
            : 200;
      await call(endpoint, ValidRoles.riffvalley).expect(expectedStatus);
      await call(endpoint, ValidRoles.superadmin).expect(expectedStatus);
    }
  });

  it('validates input DTOs and rejects unknown properties', async () => {
    await call(
      {
        method: 'post',
        path: '/api/award-genres',
        body: { title: '   ', description: '' },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'post',
        path: '/api/award-genres',
        body: { title: 'Award', description: 4 },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'post',
        path: `/api/award-genres/${genreId}/editions`,
        body: { year: 10000 },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'put',
        path: `/api/award-genres/${genreId}/editions/${editionId}/discs`,
        body: { discIds: ['invalid'] },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'put',
        path: `/api/award-genres/${genreId}/editions/${editionId}/discs`,
        body: { discIds: [discId, discId] },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'put',
        path: `/api/award-genres/${genreId}/editions/${editionId}/discs`,
        body: { discIds: [], extra: true },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      { method: 'get', path: '/api/award-genres/not-a-uuid' },
      ValidRoles.riffvalley,
    ).expect(400);
  });

  function call(
    endpoint: {
      method: 'get' | 'post' | 'patch' | 'put' | 'delete';
      path: string;
      body?: object;
    },
    role?: ValidRoles,
  ) {
    let req = request(app.getHttpServer())[endpoint.method](endpoint.path);
    if (endpoint.body) req = req.send(endpoint.body);
    if (role) {
      const payload: JwtPayload = {
        id: role,
        username: role,
        role,
        clientType: 'app',
      };
      req = req.set('Authorization', `Bearer ${jwtService.sign(payload)}`);
    }
    return req;
  }

  function userFor(role: ValidRoles): User {
    return {
      id: role,
      username: role,
      role,
      isActive: true,
      credentialVersion: 0,
    } as User;
  }
});
