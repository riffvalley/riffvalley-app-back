import {
  INestApplication,
  Logger,
  ServiceUnavailableException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import {
  CLOUDFLARE_TURNSTILE_EXPECTED_HOSTNAME,
  CLOUDFLARE_TURNSTILE_SECRET_KEY,
  CLOUDFLARE_TURNSTILE_SITEVERIFY_URL,
  CloudflareTurnstileService,
} from 'src/integrations/cloudflare-turnstile-integration/cloudflare-turnstile.service';
import { User } from '../entities/user.entity';
import { AuthController } from '../auth.controller';
import { AuthService } from '../auth.service';
import { ValidRoles } from '../interfaces/valid-roles';
import { UsersService } from '../../users/users.service';
import { ActivityService } from '../../activity/activity.service';
import { SessionsService } from '../../sessions/sessions.service';
import { AuthRateLimitService } from '../rate-limiting/auth-rate-limit.service';
import { PasswordResetService } from '../password-reset/password-reset.service';
import { MailService } from 'src/communications/mail/mail.service';

describe('public registration HTTP contract', () => {
  const originalFetch = global.fetch;
  const turnstileSecret = 'turnstile-test-secret';
  const expectedHostname = 'app.riffvalley.es';
  const configValues: Record<string, string | undefined> = {};
  const configService = {
    get: jest.fn((key: string) => configValues[key]),
  };
  let app: INestApplication;
  let fetchMock: jest.MockedFunction<typeof fetch>;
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
  const mailService = {
    sendPublicRegistrationNotification: jest.fn(),
  };

  const siteverifyResponse = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  const requestBodyEntries = (
    init: RequestInit | undefined,
  ): Record<string, string> => {
    if (!(init?.body instanceof URLSearchParams)) {
      throw new Error('Expected a URLSearchParams request body');
    }
    return Object.fromEntries(init.body.entries());
  };

  const registrationPayload = (
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    email: 'New@Example.Test',
    username: 'new-user',
    password: 'Password1',
    confirmPassword: 'Password1',
    turnstileToken: 'valid-turnstile-token',
    ...overrides,
  });

  beforeAll(async () => {
    fetchMock = jest.fn();
    global.fetch = fetchMock;
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [AuthController],
      providers: [
        AuthService,
        CloudflareTurnstileService,
        { provide: UsersService, useValue: usersService },
        { provide: ActivityService, useValue: {} },
        { provide: ConfigService, useValue: configService },
        { provide: SessionsService, useValue: {} },
        { provide: AuthRateLimitService, useValue: authRateLimitService },
        { provide: JwtService, useValue: jwtService },
        { provide: PasswordResetService, useValue: {} },
        { provide: MailService, useValue: mailService },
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

  afterAll(async () => {
    await app.close();
    global.fetch = originalFetch;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    for (const key of Object.keys(configValues)) delete configValues[key];
    configValues[CLOUDFLARE_TURNSTILE_SECRET_KEY] = turnstileSecret;
    configValues[CLOUDFLARE_TURNSTILE_EXPECTED_HOSTNAME] = expectedHostname;
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(
      siteverifyResponse({ success: true, hostname: expectedHostname }),
    );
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
    mailService.sendPublicRegistrationNotification.mockResolvedValue(undefined);
  });

  it('registers publicly after Turnstile verification and returns only ok without user data or tokens', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send(registrationPayload())
      .expect(201);

    expect(response.body).toEqual({ ok: true });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers.pragma).toBe('no-cache');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(CLOUDFLARE_TURNSTILE_SITEVERIFY_URL);
    expect(init).toMatchObject({ method: 'POST' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(requestBodyEntries(init)).toEqual({
      secret: turnstileSecret,
      response: 'valid-turnstile-token',
    });
    expect(usersService.createAccount).toHaveBeenCalledWith({
      email: 'new@example.test',
      username: 'new-user',
      password: 'Password1',
      image: undefined,
    });
    expect(mailService.sendPublicRegistrationNotification).toHaveBeenCalledWith(
      {
        username: 'new-user',
        email: 'new@example.test',
        registeredAt: expect.any(Date),
      },
    );
    expect(jwtService.sign).not.toHaveBeenCalled();
    expect(
      authRateLimitService.consume.mock.calls[0]?.[0]?.map(
        ({ scope }: { scope: string }) => scope,
      ),
    ).toEqual(['register_ip', 'register_account']);
  });

  it('rejects a missing turnstile token before calling Siteverify or creating the account', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send({
        email: 'new@example.test',
        username: 'new-user',
        password: 'Password1',
        confirmPassword: 'Password1',
      })
      .expect(400);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(usersService.createAccount).not.toHaveBeenCalled();
    expect(
      mailService.sendPublicRegistrationNotification,
    ).not.toHaveBeenCalled();
  });

  it('rejects mismatched passwords and extra administrative fields', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send(registrationPayload({ confirmPassword: 'Password2' }))
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send(registrationPayload({ role: ValidRoles.superadmin }))
      .expect(400);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(usersService.createAccount).not.toHaveBeenCalled();
    expect(
      mailService.sendPublicRegistrationNotification,
    ).not.toHaveBeenCalled();
  });

  it('rejects an invalid Turnstile token and never creates the account', async () => {
    fetchMock.mockResolvedValue(
      siteverifyResponse({
        success: false,
        'error-codes': ['invalid-input-response'],
      }),
    );

    const response = await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send(registrationPayload())
      .expect(400);

    expect(JSON.stringify(response.body)).not.toContain(
      'valid-turnstile-token',
    );
    expect(JSON.stringify(response.body)).not.toContain(turnstileSecret);
    expect(usersService.isUsernameTaken).not.toHaveBeenCalled();
    expect(usersService.isEmailTaken).not.toHaveBeenCalled();
    expect(usersService.createAccount).not.toHaveBeenCalled();
    expect(
      mailService.sendPublicRegistrationNotification,
    ).not.toHaveBeenCalled();
    expect(authRateLimitService.consume).toHaveBeenCalledTimes(1);
  });

  it('rejects an expired or already used Turnstile token', async () => {
    fetchMock.mockResolvedValue(
      siteverifyResponse({
        success: false,
        'error-codes': ['timeout-or-duplicate'],
      }),
    );

    await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send(registrationPayload())
      .expect(400);

    expect(usersService.createAccount).not.toHaveBeenCalled();
    expect(
      mailService.sendPublicRegistrationNotification,
    ).not.toHaveBeenCalled();
  });

  it('rejects a valid token issued for an unexpected hostname', async () => {
    fetchMock.mockResolvedValue(
      siteverifyResponse({ success: true, hostname: 'unexpected.example' }),
    );

    await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send(registrationPayload())
      .expect(400);

    expect(usersService.createAccount).not.toHaveBeenCalled();
    expect(
      mailService.sendPublicRegistrationNotification,
    ).not.toHaveBeenCalled();
  });

  it('returns 503 when Cloudflare Siteverify is unreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    const response = await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send(registrationPayload())
      .expect(503);

    expect(response.body).toMatchObject({ statusCode: 503 });
    expect(JSON.stringify(response.body)).not.toContain('fetch failed');
    expect(JSON.stringify(response.body)).not.toContain(turnstileSecret);
    expect(usersService.createAccount).not.toHaveBeenCalled();
    expect(
      mailService.sendPublicRegistrationNotification,
    ).not.toHaveBeenCalled();
  });

  it('returns 503 when Cloudflare Siteverify times out', async () => {
    const timeoutError = new Error('The operation was aborted due to timeout');
    timeoutError.name = 'TimeoutError';
    fetchMock.mockRejectedValue(timeoutError);

    const response = await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send(registrationPayload())
      .expect(503);

    expect(response.body).toMatchObject({ statusCode: 503 });
    expect(usersService.createAccount).not.toHaveBeenCalled();
    expect(
      mailService.sendPublicRegistrationNotification,
    ).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when the Turnstile secret is not configured', async () => {
    delete configValues[CLOUDFLARE_TURNSTILE_SECRET_KEY];

    const response = await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send(registrationPayload())
      .expect(503);

    expect(response.body).toMatchObject({ statusCode: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(usersService.createAccount).not.toHaveBeenCalled();
    expect(
      mailService.sendPublicRegistrationNotification,
    ).not.toHaveBeenCalled();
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
        .send(
          registrationPayload({
            email: 'taken@example.test',
            username: 'taken-user',
          }),
        )
        .expect(400);

      expect(usersService.createAccount).not.toHaveBeenCalled();
      expect(
        mailService.sendPublicRegistrationNotification,
      ).not.toHaveBeenCalled();
    },
  );

  it('returns generic 429 with Retry-After and fails closed before creating the account', async () => {
    authRateLimitService.consume.mockResolvedValueOnce(37);
    const limited = await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send(registrationPayload())
      .expect(429);
    expect(limited.headers['retry-after']).toBe('37');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(usersService.createAccount).not.toHaveBeenCalled();
    expect(
      mailService.sendPublicRegistrationNotification,
    ).not.toHaveBeenCalled();

    authRateLimitService.consume.mockRejectedValueOnce(
      new ServiceUnavailableException(
        'Authentication controls are unavailable',
      ),
    );
    const unavailable = await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send(registrationPayload())
      .expect(503);
    expect(unavailable.body).toMatchObject({ statusCode: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(usersService.createAccount).not.toHaveBeenCalled();
    expect(
      mailService.sendPublicRegistrationNotification,
    ).not.toHaveBeenCalled();
  });

  it('keeps the public ok response when the registration notification fails', async () => {
    const loggerError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation();
    try {
      mailService.sendPublicRegistrationNotification.mockRejectedValueOnce(
        new Error('SMTP unavailable'),
      );

      const response = await request(app.getHttpServer())
        .post('/api/auth/public-register')
        .send(registrationPayload())
        .expect(201);

      expect(response.body).toEqual({ ok: true });
      expect(usersService.createAccount).toHaveBeenCalled();
      expect(
        mailService.sendPublicRegistrationNotification,
      ).toHaveBeenCalledTimes(1);
    } finally {
      loggerError.mockRestore();
    }
  });

  it('does not send a notification when account creation fails', async () => {
    usersService.createAccount.mockRejectedValueOnce(new Error('db down'));

    await request(app.getHttpServer())
      .post('/api/auth/public-register')
      .send(registrationPayload())
      .expect(500);

    expect(
      mailService.sendPublicRegistrationNotification,
    ).not.toHaveBeenCalled();
  });

  it('preserves the legacy POST /auth/register response with user data and token without Turnstile', async () => {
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
    expect(fetchMock).not.toHaveBeenCalled();
    expect(usersService.isUsernameTaken).not.toHaveBeenCalled();
    expect(usersService.isEmailTaken).not.toHaveBeenCalled();
    expect(
      mailService.sendPublicRegistrationNotification,
    ).not.toHaveBeenCalled();
  });
});
