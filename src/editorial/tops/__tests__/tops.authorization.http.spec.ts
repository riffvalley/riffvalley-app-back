import {
  ConflictException,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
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
import { TopsController } from '../tops.controller';
import { TopsService } from '../tops.service';
import { TOP_COVER_MAX_BYTES } from '../helpers/top-cover';
import { currentMadridYear } from '../dto/edition-year.validator';

const secret = 'tops-administration-http-test-secret';
const topId = '00000000-0000-4000-8000-000000000001';
const discId = '00000000-0000-4000-8000-000000000002';
const currentYear = currentMadridYear();
const topView = {
  id: topId,
  title: 'Top',
  date: '2026-02-28',
  editionYear: currentYear,
  status: 'published',
  discId,
  disc: { id: discId, name: 'Album', artistName: 'Artist', image: null },
  articleUrl: null,
  instagramUrl: null,
  reelCoverUrl: null,
  isPublished: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('Tops administrative HTTP authorization', () => {
  const usersService = {
    findById: jest.fn<Promise<User | null>, [string]>(),
    findIdentityById: jest.fn<Promise<User | null>, [string]>(),
  };
  const topsService = {
    findAvailableYears: jest.fn(),
    findAllPublic: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    uploadCover: jest.fn(),
    removeCover: jest.fn(),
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
      controllers: [TopsController],
      providers: [
        JwtStrategy,
        UserRoleGuard,
        { provide: UsersService, useValue: usersService },
        { provide: ConfigService, useValue: { get: () => secret } },
        { provide: TopsService, useValue: topsService },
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
    await app.listen(0, '127.0.0.1');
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
    topsService.findAll.mockResolvedValue([topView]);
    topsService.findAvailableYears.mockResolvedValue([]);
    topsService.findAllPublic.mockResolvedValue([]);
    topsService.findOne.mockResolvedValue(topView);
    topsService.create.mockResolvedValue(topView);
    topsService.update.mockResolvedValue(topView);
    topsService.remove.mockResolvedValue(undefined);
    topsService.uploadCover.mockResolvedValue(topView);
    topsService.removeCover.mockResolvedValue({
      ...topView,
      reelCoverUrl: null,
    });
  });

  it('applies the full identity matrix to every administrative endpoint', async () => {
    const cases = [
      { method: 'get', path: '/api/tops' },
      { method: 'get', path: `/api/tops/${topId}` },
      {
        method: 'post',
        path: '/api/tops',
        body: {
          title: 'Top',
          discId,
          date: '2026-02-28',
          editionYear: currentYear,
        },
      },
      {
        method: 'patch',
        path: `/api/tops/${topId}`,
        body: { isPublished: true },
      },
      { method: 'delete', path: `/api/tops/${topId}` },
      {
        method: 'put',
        path: `/api/tops/${topId}/cover`,
        file: {
          buffer: Buffer.from([0xff, 0xd8, 0xff]),
          filename: 'cover.jpg',
          contentType: 'image/jpeg',
        },
      },
      { method: 'delete', path: `/api/tops/${topId}/cover` },
    ] as const;

    for (const endpoint of cases) {
      await call(endpoint).expect(401);
      await call(endpoint, ValidRoles.user).expect(403);
      await call(endpoint, ValidRoles.collaborator).expect(403);
      await call(endpoint, ValidRoles.riffvalley).expect(
        endpoint.method === 'post'
          ? 201
          : endpoint.method === 'delete' && !endpoint.path.endsWith('/cover')
            ? 204
            : 200,
      );
      await call(endpoint, ValidRoles.superadmin).expect(
        endpoint.method === 'post'
          ? 201
          : endpoint.method === 'delete' && !endpoint.path.endsWith('/cover')
            ? 204
            : 200,
      );
    }
  });

  it('maps invalid input, missing records, and cover concurrency conflicts to HTTP errors', async () => {
    await call(
      { method: 'put', path: `/api/tops/${topId}/cover` },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      { method: 'get', path: '/api/tops/not-a-uuid' },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'post',
        path: '/api/tops',
        body: {
          title: 'Top',
          discId,
          date: '2026-02-28',
          editionYear: currentYear,
          coverKey: 'secret',
        },
      },
      ValidRoles.riffvalley,
    ).expect(400);

    topsService.findOne.mockRejectedValue(
      new NotFoundException('Top not found'),
    );
    await call(
      { method: 'get', path: `/api/tops/${topId}` },
      ValidRoles.riffvalley,
    ).expect(404);

    topsService.uploadCover.mockRejectedValue(
      new ConflictException('Top cover changed concurrently'),
    );
    await call(
      {
        method: 'put',
        path: `/api/tops/${topId}/cover`,
        file: {
          buffer: Buffer.from([0xff, 0xd8, 0xff]),
          filename: 'cover.jpg',
          contentType: 'image/jpeg',
        },
      },
      ValidRoles.riffvalley,
    ).expect(409);

    await call(
      {
        method: 'put',
        path: `/api/tops/${topId}/cover`,
        file: {
          buffer: Buffer.from('not image'),
          filename: 'cover.gif',
          contentType: 'image/gif',
        },
      },
      ValidRoles.riffvalley,
    ).expect(400);

    const oversizedImage = Buffer.alloc(TOP_COVER_MAX_BYTES + 1);
    oversizedImage.set([0xff, 0xd8, 0xff, 0xe0]);
    await call(
      {
        method: 'put',
        path: `/api/tops/${topId}/cover`,
        file: {
          buffer: oversizedImage,
          filename: 'oversized.jpg',
          contentType: 'image/jpeg',
        },
      },
      ValidRoles.riffvalley,
    ).expect((response) => {
      expect([400, 413]).toContain(response.status);
    });
  });

  it('serves the public year route without authentication using only its public projection', async () => {
    const publicTop = {
      id: topId,
      date: '2099-02-28',
      editionYear: currentYear,
      status: 'scheduled',
      title: null,
      discCoverUrl: null,
      articleUrl: null,
      instagramUrl: 'https://www.instagram.com/reel/one',
      reelCoverUrl: null,
    };
    topsService.findAllPublic.mockResolvedValue([publicTop]);

    await request(app.getHttpServer())
      .get('/api/tops/public?year=2026')
      .expect(200)
      .expect([publicTop]);

    expect(topsService.findAllPublic).toHaveBeenCalledWith(
      expect.objectContaining({ year: 2026 }),
    );
    expect(topsService.findOne).not.toHaveBeenCalled();

    topsService.findAllPublic.mockResolvedValue([]);
    await request(app.getHttpServer())
      .get(`/api/tops/public?year=${currentYear}`)
      .expect(200)
      .expect([]);

    await request(app.getHttpServer())
      .get('/api/tops/public?year=9999')
      .expect(400);

    for (const query of [
      '',
      '?year=',
      '?year=202',
      '?year=2026.5',
      '?year=-026',
      '?year=2026-01-01',
      '?year=2019',
      `?year=${currentYear + 1}`,
      '?year=2026&isPublished=false',
      '?year=2026&plugin=writers',
    ]) {
      await request(app.getHttpServer())
        .get('/api/tops/public' + query)
        .expect(400);
    }

    await request(app.getHttpServer())
      .get('/api/tops/' + topId)
      .expect(401);
    await request(app.getHttpServer()).post('/api/tops/public').expect(404);
  });

  it('serves available edition years anonymously as a bare array of integers without colliding with existing routes', async () => {
    topsService.findAvailableYears.mockResolvedValue([2026, 2025, 2023]);

    await request(app.getHttpServer())
      .get('/api/tops/public/years')
      .expect(200)
      .expect('Content-Type', /json/)
      .expect((response) => expect(response.body).toEqual([2026, 2025, 2023]));

    expect(topsService.findAvailableYears).toHaveBeenCalledTimes(1);
    expect(topsService.findAllPublic).not.toHaveBeenCalled();
    expect(topsService.findOne).not.toHaveBeenCalled();

    topsService.findAvailableYears.mockResolvedValue([]);
    await request(app.getHttpServer())
      .get('/api/tops/public/years')
      .expect(200)
      .expect((response) => expect(response.body).toEqual([]));

    await request(app.getHttpServer())
      .get('/api/tops/public?year=2026')
      .expect(200);
    await request(app.getHttpServer()).get(`/api/tops/${topId}`).expect(401);
    await request(app.getHttpServer())
      .put(`/api/tops/${topId}/cover`)
      .expect(401);
  });

  function call(
    endpoint: {
      method: 'get' | 'post' | 'patch' | 'put' | 'delete';
      path: string;
      body?: object;
      file?: { buffer: Buffer; filename: string; contentType: string };
    },
    role?: ValidRoles,
  ) {
    const method = endpoint.method;
    let req = request(app.getHttpServer())[method](endpoint.path);
    if (endpoint.body) req = req.send(endpoint.body);
    if (endpoint.file) {
      req = req.attach('file', endpoint.file.buffer, {
        filename: endpoint.file.filename,
        contentType: endpoint.file.contentType,
      });
    }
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
