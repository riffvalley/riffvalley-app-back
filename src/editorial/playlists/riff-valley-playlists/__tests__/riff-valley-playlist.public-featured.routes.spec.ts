import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import * as request from 'supertest';
import { UsersService } from 'src/identity/users/users.service';
import { UserRoleGuard } from 'src/identity/authorization/guards/user-role/user-role.guard';
import { JwtStrategy } from 'src/identity/authorization/strategies/jwt.strategy';
import { RiffValleyPlaylistController } from '../riff-valley-playlist.controller';
import { RiffValleyPlaylistService } from '../riff-valley-playlist.service';

describe('RiffValleyPlaylist public featured HTTP route', () => {
  let app;
  let moduleRef: TestingModule;
  const service = {
    findPublicFeatured: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret: 'riff-valley-featured-test-secret' }),
        ThrottlerModule.forRoot([{ ttl: 60000, limit: 300 }]),
      ],
      controllers: [RiffValleyPlaylistController],
      providers: [
        { provide: RiffValleyPlaylistService, useValue: service },
        { provide: UsersService, useValue: { findById: jest.fn() } },
        {
          provide: ConfigService,
          useValue: { get: () => 'riff-valley-featured-test-secret' },
        },
        JwtStrategy,
        UserRoleGuard,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  it('serves the explicit playlist DTO without authentication', async () => {
    const response = {
      festivals: [
        {
          id: 'festival-id',
          name: 'Festival',
          link: 'https://open.spotify.com/playlist/1234567890123456789012',
          imageUrl: 'https://images.example/festival.jpg',
        },
      ],
      selections: [],
    };
    service.findPublicFeatured.mockResolvedValue(response);

    await request(app.getHttpServer())
      .get('/api/riff-valley-playlists/public/featured')
      .expect(200, response);

    expect(service.findPublicFeatured).toHaveBeenCalledTimes(1);
  });

  it('can return twenty random festival results and up to three selections', async () => {
    const response = {
      festivals: Array.from({ length: 20 }, (_, index) => ({
        id: `festival-${index}`,
        name: `Festival ${index}`,
        link: `https://open.spotify.com/playlist/${String(index).padStart(22, '0')}`,
        imageUrl: `https://image-cdn-ak.spotifycdn.com/image/${index}`,
      })),
      selections: Array.from({ length: 3 }, (_, index) => ({
        id: `selection-${index}`,
        name: `Selection ${index}`,
        link: `https://open.spotify.com/playlist/${String(index + 30).padStart(22, '0')}`,
        imageUrl: `https://image-cdn-ak.spotifycdn.com/image/selection-${index}`,
      })),
    };
    service.findPublicFeatured.mockResolvedValue(response);

    await request(app.getHttpServer())
      .get('/api/riff-valley-playlists/public/featured')
      .expect(200, response);

    expect(service.findPublicFeatured).toHaveBeenCalledTimes(1);
  });
});
