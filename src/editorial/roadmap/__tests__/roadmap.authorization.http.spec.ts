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
import { RoadmapLabelService } from '../roadmap-label.service';
import { RoadmapController } from '../roadmap.controller';
import { RoadmapService } from '../roadmap.service';

const secret = 'roadmap-administration-http-test-secret';
const yearId = '00000000-0000-4000-8000-000000000001';
const versionId = '00000000-0000-4000-8000-000000000002';
const objectiveId = '00000000-0000-4000-8000-000000000003';
const labelId = '00000000-0000-4000-8000-000000000004';
const targetVersionId = '00000000-0000-4000-8000-000000000005';

const labelView = { id: labelId, name: 'Platform', color: '#f4a7bb' };
const objectiveView = {
  id: objectiveId,
  versionId,
  title: 'Objective',
  description: 'Description',
  labelId,
  order: 0,
  completed: false,
  label: labelView,
};
const versionView = {
  id: versionId,
  yearId,
  name: 'v1.0',
  order: 0,
  targetDate: '2027-01-15',
  objectives: [objectiveView],
};
const yearView = {
  id: yearId,
  year: 2026,
  versions: [versionView],
};

describe('Roadmap HTTP authorization and validation', () => {
  const usersService = {
    findById: jest.fn<Promise<User | null>, [string]>(),
    findIdentityById: jest.fn<Promise<User | null>, [string]>(),
  };
  const roadmapService = {
    findRoadmap: jest.fn(),
    findYears: jest.fn(),
    findYear: jest.fn(),
    findVersionsByYear: jest.fn(),
    findVersion: jest.fn(),
    findObjectivesByVersion: jest.fn(),
    findObjective: jest.fn(),
    createYear: jest.fn(),
    updateYear: jest.fn(),
    removeYear: jest.fn(),
    createVersion: jest.fn(),
    updateVersion: jest.fn(),
    removeVersion: jest.fn(),
    createObjective: jest.fn(),
    updateObjective: jest.fn(),
    removeObjective: jest.fn(),
    moveObjective: jest.fn(),
    reorderObjectives: jest.fn(),
  };
  const roadmapLabelService = {
    findAll: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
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
      controllers: [RoadmapController],
      providers: [
        JwtStrategy,
        UserRoleGuard,
        { provide: UsersService, useValue: usersService },
        { provide: ConfigService, useValue: { get: () => secret } },
        { provide: RoadmapService, useValue: roadmapService },
        { provide: RoadmapLabelService, useValue: roadmapLabelService },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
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
    roadmapService.findRoadmap.mockResolvedValue([yearView]);
    roadmapService.findYears.mockResolvedValue([yearView]);
    roadmapService.findYear.mockResolvedValue(yearView);
    roadmapService.findVersionsByYear.mockResolvedValue([versionView]);
    roadmapService.findVersion.mockResolvedValue(versionView);
    roadmapService.findObjectivesByVersion.mockResolvedValue([objectiveView]);
    roadmapService.findObjective.mockResolvedValue(objectiveView);
    roadmapService.createYear.mockResolvedValue(yearView);
    roadmapService.updateYear.mockResolvedValue(yearView);
    roadmapService.removeYear.mockResolvedValue(undefined);
    roadmapService.createVersion.mockResolvedValue(versionView);
    roadmapService.updateVersion.mockResolvedValue(versionView);
    roadmapService.removeVersion.mockResolvedValue(undefined);
    roadmapService.createObjective.mockResolvedValue(objectiveView);
    roadmapService.updateObjective.mockResolvedValue(objectiveView);
    roadmapService.removeObjective.mockResolvedValue(undefined);
    roadmapService.moveObjective.mockResolvedValue({
      ...objectiveView,
      versionId: targetVersionId,
    });
    roadmapService.reorderObjectives.mockResolvedValue([objectiveView]);
    roadmapLabelService.findAll.mockResolvedValue([labelView]);
    roadmapLabelService.findOne.mockResolvedValue(labelView);
    roadmapLabelService.create.mockResolvedValue(labelView);
    roadmapLabelService.update.mockResolvedValue(labelView);
    roadmapLabelService.remove.mockResolvedValue(undefined);
  });

  it('serves every roadmap and label read route publicly', async () => {
    const cases = [
      { path: '/api/roadmap', call: roadmapService.findRoadmap },
      { path: '/api/roadmap/years', call: roadmapService.findYears },
      { path: `/api/roadmap/years/${yearId}`, call: roadmapService.findYear },
      {
        path: `/api/roadmap/years/${yearId}/versions`,
        call: roadmapService.findVersionsByYear,
      },
      {
        path: `/api/roadmap/versions/${versionId}`,
        call: roadmapService.findVersion,
      },
      {
        path: `/api/roadmap/versions/${versionId}/objectives`,
        call: roadmapService.findObjectivesByVersion,
      },
      {
        path: `/api/roadmap/objectives/${objectiveId}`,
        call: roadmapService.findObjective,
      },
      { path: '/api/roadmap/labels', call: roadmapLabelService.findAll },
      {
        path: `/api/roadmap/labels/${labelId}`,
        call: roadmapLabelService.findOne,
      },
    ] as const;

    for (const endpoint of cases) {
      const response = await request(app.getHttpServer())
        .get(endpoint.path)
        .expect(200);
      expect(response.body).toBeDefined();
      expect(endpoint.call).toHaveBeenCalledTimes(1);
    }
  });

  it('requires riffvalley or superadmin for every management mutation', async () => {
    const endpoints = [
      {
        method: 'post',
        path: '/api/roadmap/years',
        body: { year: 2026 },
        status: 201,
      },
      {
        method: 'patch',
        path: `/api/roadmap/years/${yearId}`,
        body: { year: 2027 },
        status: 200,
      },
      {
        method: 'delete',
        path: `/api/roadmap/years/${yearId}`,
        status: 204,
      },
      {
        method: 'post',
        path: `/api/roadmap/years/${yearId}/versions`,
        body: { name: 'v1.0', targetDate: '2027-01-15' },
        status: 201,
      },
      {
        method: 'patch',
        path: `/api/roadmap/versions/${versionId}`,
        body: { name: 'v1.1', order: 1, targetDate: null },
        status: 200,
      },
      {
        method: 'delete',
        path: `/api/roadmap/versions/${versionId}`,
        status: 204,
      },
      {
        method: 'post',
        path: `/api/roadmap/versions/${versionId}/objectives`,
        body: {
          title: 'Objective',
          description: 'Description',
          completed: false,
        },
        status: 201,
      },
      {
        method: 'patch',
        path: `/api/roadmap/objectives/${objectiveId}`,
        body: { title: 'Updated', completed: true },
        status: 200,
      },
      {
        method: 'delete',
        path: `/api/roadmap/objectives/${objectiveId}`,
        status: 204,
      },
      {
        method: 'patch',
        path: `/api/roadmap/objectives/${objectiveId}/move`,
        body: { versionId: targetVersionId },
        status: 200,
      },
      {
        method: 'put',
        path: `/api/roadmap/versions/${versionId}/objectives/reorder`,
        body: { objectiveIds: [objectiveId] },
        status: 200,
      },
      {
        method: 'post',
        path: '/api/roadmap/labels',
        body: { name: 'Platform', color: '#f4a7bb' },
        status: 201,
      },
      {
        method: 'patch',
        path: `/api/roadmap/labels/${labelId}`,
        body: { name: 'Product' },
        status: 200,
      },
      {
        method: 'delete',
        path: `/api/roadmap/labels/${labelId}`,
        status: 204,
      },
    ] as const;

    for (const endpoint of endpoints) {
      await call(endpoint).expect(401);
      await call(endpoint, ValidRoles.user).expect(403);
      await call(endpoint, ValidRoles.collaborator).expect(403);
      await call(endpoint, ValidRoles.riffvalley).expect(endpoint.status);
      await call(endpoint, ValidRoles.superadmin).expect(endpoint.status);
    }
  });

  it('validates UUID parameters and management payloads', async () => {
    await request(app.getHttpServer())
      .get('/api/roadmap/years/not-a-uuid')
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/roadmap/labels/not-a-uuid')
      .expect(400);

    await call(
      { method: 'post', path: '/api/roadmap/years', body: { year: 0 } },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'post',
        path: '/api/roadmap/years',
        body: { year: 2026, extra: true },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'post',
        path: `/api/roadmap/years/${yearId}/versions`,
        body: { name: '   ' },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'post',
        path: `/api/roadmap/years/${yearId}/versions`,
        body: { name: 'v1.0', targetDate: '2026-02-30' },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'patch',
        path: `/api/roadmap/versions/${versionId}`,
        body: { targetDate: 'not-a-date' },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'post',
        path: `/api/roadmap/versions/${versionId}/objectives`,
        body: { title: '', description: 'Description' },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'patch',
        path: `/api/roadmap/objectives/${objectiveId}`,
        body: { completed: null },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'patch',
        path: `/api/roadmap/objectives/${objectiveId}`,
        body: { labelId: 'not-a-uuid' },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'patch',
        path: `/api/roadmap/objectives/${objectiveId}/move`,
        body: {},
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'put',
        path: `/api/roadmap/versions/${versionId}/objectives/reorder`,
        body: { objectiveIds: [objectiveId, objectiveId] },
      },
      ValidRoles.riffvalley,
    ).expect(400);
    await call(
      {
        method: 'post',
        path: '/api/roadmap/labels',
        body: { name: 'Platform' },
      },
      ValidRoles.riffvalley,
    ).expect(400);
  });

  it('propagates not-found and conflict errors from roadmap services', async () => {
    roadmapService.findYear.mockRejectedValue(
      new NotFoundException('Roadmap year not found'),
    );
    await request(app.getHttpServer())
      .get(`/api/roadmap/years/${yearId}`)
      .expect(404);

    roadmapService.createYear.mockRejectedValue(
      new ConflictException('Roadmap year already exists'),
    );
    await call(
      { method: 'post', path: '/api/roadmap/years', body: { year: 2026 } },
      ValidRoles.riffvalley,
    ).expect(409);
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
