import {
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import * as request from 'supertest';
import { User } from 'src/identity/auth/entities/user.entity';
import { JwtPayload } from 'src/identity/auth/interfaces/jwt-payload.interface';
import { UsersService } from 'src/identity/users/users.service';
import { UserRoleGuard } from 'src/identity/authorization/guards/user-role/user-role.guard';
import { JwtStrategy } from 'src/identity/authorization/strategies/jwt.strategy';
import { ValidRoles } from 'src/identity/authorization/interfaces/valid-roles';
import { PublicProfileController } from '../public-profile.controller';
import { PublicProfileService } from '../public-profile.service';
import { getPublicProfileCurrentYear } from '../dto/public-profile-album-ranking-query.dto';

describe('GET /api/users/:userId/public-profile authorization', () => {
  const secret = 'public-profile-http-test-secret';
  const usersService = {
    findById: jest.fn<Promise<User | null>, [string]>(),
    findIdentityById: jest.fn<Promise<User | null>, [string]>(),
  };
  const publicProfileService = {
    getPublicProfile: jest.fn(),
    getAlbumRanking: jest.fn(),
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
      controllers: [PublicProfileController],
      providers: [
        JwtStrategy,
        UserRoleGuard,
        { provide: UsersService, useValue: usersService },
        { provide: ConfigService, useValue: { get: () => secret } },
        { provide: PublicProfileService, useValue: publicProfileService },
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
      Object.assign(new User(), {
        id,
        username: 'listener',
        role: ValidRoles.user,
        isActive: true,
        credentialVersion: 0,
      }),
    );
    publicProfileService.getPublicProfile.mockResolvedValue({
      user: {
        id: '123e4567-e89b-42d3-a456-426614174111',
        displayName: 'listener',
        avatarUrl: null,
        joinedAt: '2024-06-01T00:00:00.000Z',
      },
      summary: {
        ratedDiscCount: 0,
        averageRating: null,
        distinctArtistCount: 0,
        distinctGenreCount: 0,
      },
      period: getPublicProfileCurrentYear(),
      communityRanking: { position: null, eligibleUsers: 0 },
      favoriteAlbums: [],
      favoriteGenres: [],
      recentRatings: [],
    });
    publicProfileService.getAlbumRanking.mockResolvedValue({
      year: 2026,
      items: [],
    });
  });

  function getWithUserToken(
    sessionUserId: string,
    profileUserId: string,
    subroute = '',
  ) {
    const token = jwtService.sign({
      id: sessionUserId,
      username: 'listener',
      role: ValidRoles.user,
      credentialVersion: 0,
    } satisfies JwtPayload);
    return request(app.getHttpServer())
      .get(`/api/users/${profileUserId}/public-profile${subroute}`)
      .set('Authorization', `Bearer ${token}`);
  }

  it('rejects requests without authentication', async () => {
    await request(app.getHttpServer())
      .get('/api/users/123e4567-e89b-42d3-a456-426614174111/public-profile')
      .expect(401);
    expect(publicProfileService.getPublicProfile).not.toHaveBeenCalled();

    await request(app.getHttpServer())
      .get(
        '/api/users/123e4567-e89b-42d3-a456-426614174111/public-profile/album-ranking',
      )
      .expect(401);
    expect(publicProfileService.getAlbumRanking).not.toHaveBeenCalled();
  });

  it.each([
    [
      'own profile',
      '123e4567-e89b-42d3-a456-426614174111',
      '123e4567-e89b-42d3-a456-426614174111',
    ],
    [
      'another user profile',
      '123e4567-e89b-42d3-a456-426614174111',
      '123e4567-e89b-42d3-a456-426614174222',
    ],
  ])(
    'allows an authenticated standard user to read the %s',
    async (_label, sessionUserId, targetId) => {
      await getWithUserToken(sessionUserId, targetId).expect(200);

      expect(usersService.findById).toHaveBeenCalledWith(sessionUserId);
      expect(publicProfileService.getPublicProfile).toHaveBeenCalledWith(
        targetId,
        expect.objectContaining({
          albumLimit: 5,
          genreLimit: 6,
          period: getPublicProfileCurrentYear(),
        }),
      );
    },
  );

  it('validates UUIDs, periods, and bounded block limits before calling the service', async () => {
    const profileId = '123e4567-e89b-42d3-a456-426614174111';
    const token = jwtService.sign({
      id: profileId,
      username: 'listener',
      role: ValidRoles.user,
      credentialVersion: 0,
    } satisfies JwtPayload);
    await request(app.getHttpServer())
      .get('/api/users/not-a-uuid/public-profile')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
    await getWithUserToken(
      '123e4567-e89b-42d3-a456-426614174111',
      '123e4567-e89b-42d3-a456-426614174111',
    )
      .query({ albumLimit: 13 })
      .expect(400);
    await getWithUserToken(profileId, profileId)
      .query({ period: 'all', albumLimit: 12, genreLimit: 12 })
      .expect(200);
    expect(publicProfileService.getPublicProfile).toHaveBeenCalledWith(
      profileId,
      expect.objectContaining({
        period: 'all',
        albumLimit: 12,
        genreLimit: 12,
      }),
    );
    publicProfileService.getPublicProfile.mockRejectedValueOnce(
      new NotFoundException(),
    );
    await getWithUserToken(profileId, profileId).expect(404);
    await getWithUserToken(profileId, profileId)
      .query({ genreLimit: 13 })
      .expect(400);
    await getWithUserToken(profileId, profileId)
      .query({ period: '2024' })
      .expect(400);
    await getWithUserToken(profileId, profileId)
      .query({ period: String(getPublicProfileCurrentYear() + 1) })
      .expect(400);
    await getWithUserToken(profileId, profileId)
      .query({ period: 'not-a-period' })
      .expect(400);
  });

  it.each([
    [
      'own profile',
      '123e4567-e89b-42d3-a456-426614174111',
      '123e4567-e89b-42d3-a456-426614174111',
    ],
    [
      'another user profile',
      '123e4567-e89b-42d3-a456-426614174111',
      '123e4567-e89b-42d3-a456-426614174222',
    ],
  ])(
    'allows a standard authenticated user to read the annual ranking for the %s',
    async (_label, sessionUserId, targetId) => {
      await getWithUserToken(sessionUserId, targetId, '/album-ranking').expect(
        200,
      );

      expect(publicProfileService.getAlbumRanking).toHaveBeenCalledWith(
        targetId,
        expect.objectContaining({
          year: getPublicProfileCurrentYear(),
          limit: 5,
        }),
      );
    },
  );

  it('validates annual year, maximum limit, and maps inactive users to 404', async () => {
    const profileId = '123e4567-e89b-42d3-a456-426614174111';
    const token = jwtService.sign({
      id: profileId,
      username: 'listener',
      role: ValidRoles.user,
      credentialVersion: 0,
    } satisfies JwtPayload);
    const requestRanking = (year: number, limit: number) =>
      request(app.getHttpServer())
        .get(`/api/users/${profileId}/public-profile/album-ranking`)
        .set('Authorization', `Bearer ${token}`)
        .query({ year, limit });

    await requestRanking(2024, 5).expect(400);
    await requestRanking(getPublicProfileCurrentYear() + 1, 5).expect(400);
    await requestRanking(getPublicProfileCurrentYear(), 13).expect(400);
    await requestRanking(2025, 12).expect(200);
    expect(publicProfileService.getAlbumRanking).toHaveBeenCalledWith(
      profileId,
      expect.objectContaining({ year: 2025, limit: 12 }),
    );
    publicProfileService.getAlbumRanking.mockRejectedValueOnce(
      new NotFoundException(),
    );
    await requestRanking(getPublicProfileCurrentYear(), 5).expect(404);
  });
});
