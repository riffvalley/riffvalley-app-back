import {
  INestApplication,
  ServiceUnavailableException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { User } from '../entities/user.entity';
import { AuthController } from '../auth.controller';
import { AuthService } from '../auth.service';
import { ValidRoles } from '../interfaces/valid-roles';
import { UsersService } from '../../users/users.service';
import { ActivityService } from '../../activity/activity.service';
import { SessionsService } from '../../sessions/sessions.service';
import { AuthRateLimitService } from '../rate-limiting/auth-rate-limit.service';
import { PasswordResetService } from '../password-reset/password-reset.service';

describe('public registration HTTP contract', () => {
  let app: INestApplication;
  const usersService = {
    isUsernameTaken: jest.fn(),
    isEmailTaken: jest.fn(),
    createAccount: jest.fn(),
  };
  const authRateLimitService = {
    consume: jest.fn().mockResolvedValue(null),
  };
  const jwtService = {
    sign: jest.fn().mockReturnValue('legacy-signed-token'),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [AuthController],
      providers: [
        AuthService,
        { provide: UsersService, useValue: usersService },
        { provide: ActivityService, useValue: {} },
        { provide: ConfigService, useValue: { get: jest.fn() } },
        { provide: SessionsService, useValue: {} },
        { provide: AuthRateLimitService, useValue: authRateLimitService },
        { provide: JwtService, useValue: jwtService },
        { provide: PasswordResetService, useValue: {} },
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
  });

  afterAll(async () => app.close());

  beforeEach(() => {
    jest.clearAllMocks();
    usersService.isUsernameTaken.mockResolvedValue(false);
    usersService.isEmailTaken.mockResolvedValue(false);
    usersService.createAccount.mockResolvedValue(
      Object.assign(new User(), {
        id: 'user-1',
        username: 'new-user',
        role: ValidRoles.user,
      }),
    );
    authRateLimitService.consume.mockResolvedValue(null);
  });

  it('registers publicly and returns only ok without user data or tokens', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send({
        email: 'New@Example.Test',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password1',
      })
      .expect(201);

    expect(response.body).toEqual({ ok: true });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers.pragma).toBe('no-cache');
    expect(usersService.createAccount).toHaveBeenCalledWith({
      email: 'new@example.test',
      username: 'new-user',
      password: 'Password1',
      image: undefined,
    });
    expect(jwtService.sign).not.toHaveBeenCalled();
    expect(
      authRateLimitService.consume.mock.calls[0]?.[0]?.map(
        ({ scope }: { scope: string }) => scope,
      ),
    ).toEqual(['register_ip', 'register_account']);
  });

  it('rejects mismatched passwords and extra administrative fields', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send({
        email: 'new@example.test',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password2',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send({
        email: 'new@example.test',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password1',
        role: ValidRoles.superadmin,
      })
      .expect(400);

    expect(usersService.createAccount).not.toHaveBeenCalled();
  });

  it.each([
    ['username', true, false],
    ['email', false, true],
  ])(
    'rejects registration when the %s already exists',
    async (_field, usernameTaken, emailTaken) => {
      usersService.isUsernameTaken.mockResolvedValue(usernameTaken);
      usersService.isEmailTaken.mockResolvedValue(emailTaken);

      await request(app.getHttpServer())
        .post('/api/auth/public-register')
        .send({
          email: 'taken@example.test',
          username: 'taken-user',
          password: 'Password1',
          confirmPassword: 'Password1',
        })
        .expect(400);

      expect(usersService.createAccount).not.toHaveBeenCalled();
    },
  );

  it('returns generic 429 with Retry-After and fails closed before creating the account', async () => {
    authRateLimitService.consume.mockResolvedValueOnce(37);
    const limited = await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send({
        email: 'new@example.test',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password1',
      })
      .expect(429);
    expect(limited.headers['retry-after']).toBe('37');
    expect(usersService.createAccount).not.toHaveBeenCalled();

    authRateLimitService.consume.mockRejectedValueOnce(
      new ServiceUnavailableException(
        'Authentication controls are unavailable',
      ),
    );
    const unavailable = await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send({
        email: 'new@example.test',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password1',
      })
      .expect(503);
    expect(unavailable.body).toMatchObject({ statusCode: 503 });
    expect(usersService.createAccount).not.toHaveBeenCalled();
  });

  it('preserves the legacy POST /auth/register response with user data and token', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        email: 'legacy@example.test',
        username: 'legacy-user',
        password: 'Password1',
      })
      .expect(201);

    expect(response.body).toMatchObject({
      id: 'user-1',
      username: 'new-user',
      role: ValidRoles.user,
      token: 'legacy-signed-token',
    });
    expect(usersService.isUsernameTaken).not.toHaveBeenCalled();
    expect(usersService.isEmailTaken).not.toHaveBeenCalled();
  });
});
