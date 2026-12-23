import { ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as request from 'supertest';
import { DiscsController } from '../../discs.controller';
import { DiscsService } from '../../discs.service';
import { DiscListService } from '../../list/disc-list.service';
import { MonthlyFeaturedService } from '../monthly-featured.service';
import { UserRoleGuard } from 'src/identity/auth/guards/user-role/user-role.guard';

describe('GET /api/discs/public/monthly-featured', () => {
  let app;
  let moduleRef: TestingModule;
  const response = {
    month: 12,
    year: 2026,
    discs: [
      {
        id: 'disc-id',
        artistName: 'Artist',
        title: 'Release',
        coverUrl: 'https://img.test/cover.jpg',
        genre: 'Rock',
        genreColor: '#123456',
        score: 8.25,
      },
    ],
  };

  beforeEach(async () => {
    moduleRef = await Test.createTestingModule({
      controllers: [DiscsController],
      providers: [
        { provide: DiscsService, useValue: {} },
        { provide: DiscListService, useValue: {} },
        {
          provide: MonthlyFeaturedService,
          useValue: { findCurrentMonth: jest.fn().mockResolvedValue(response) },
        },
      ],
    })
      .overrideGuard(UserRoleGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
    );
    await app.init();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  it('returns the minimal monthly payload without a session', async () => {
    await request(app.getHttpServer())
      .get('/api/discs/public/monthly-featured')
      .expect(200)
      .expect(response);
  });
});
