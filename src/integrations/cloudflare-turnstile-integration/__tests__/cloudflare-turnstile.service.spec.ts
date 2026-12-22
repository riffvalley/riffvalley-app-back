import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  CLOUDFLARE_TURNSTILE_EXPECTED_HOSTNAME,
  CLOUDFLARE_TURNSTILE_SECRET_KEY,
  CLOUDFLARE_TURNSTILE_SITEVERIFY_URL,
  CloudflareTurnstileService,
} from '../cloudflare-turnstile.service';

describe('CloudflareTurnstileService', () => {
  const originalFetch = global.fetch;
  const secret = 'turnstile-test-secret';
  const expectedHostname = 'app.riffvalley.es';
  const configValues: Record<string, string | undefined> = {};
  const configService = {
    get: jest.fn((key: string) => configValues[key]),
  };
  let fetchMock: jest.MockedFunction<typeof fetch>;
  let service: CloudflareTurnstileService;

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

  beforeEach(() => {
    jest.clearAllMocks();
    for (const key of Object.keys(configValues)) delete configValues[key];
    configValues[CLOUDFLARE_TURNSTILE_SECRET_KEY] = secret;
    configValues[CLOUDFLARE_TURNSTILE_EXPECTED_HOSTNAME] = expectedHostname;
    fetchMock = jest.fn();
    global.fetch = fetchMock;
    service = new CloudflareTurnstileService(configService as never);
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('verifies the token through Siteverify with a bounded request', async () => {
    fetchMock.mockResolvedValue(
      siteverifyResponse({ success: true, hostname: expectedHostname }),
    );

    await expect(service.verifyToken('valid-turnstile-token')).resolves.toBe(
      undefined,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(CLOUDFLARE_TURNSTILE_SITEVERIFY_URL);
    expect(init).toMatchObject({
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(requestBodyEntries(init)).toEqual({
      secret,
      response: 'valid-turnstile-token',
    });
    expect(String(url)).not.toContain(secret);
  });

  it('accepts a valid token without checking hostname when no hostname is configured', async () => {
    delete configValues[CLOUDFLARE_TURNSTILE_EXPECTED_HOSTNAME];
    fetchMock.mockResolvedValue(
      siteverifyResponse({ success: true, hostname: 'other.example' }),
    );

    await expect(service.verifyToken('valid-turnstile-token')).resolves.toBe(
      undefined,
    );
  });

  it('accepts a valid token issued for any configured hostname', async () => {
    configValues[CLOUDFLARE_TURNSTILE_EXPECTED_HOSTNAME] =
      'app.riffvalley.es, beta.riffvalley.es';
    fetchMock.mockResolvedValue(
      siteverifyResponse({ success: true, hostname: 'beta.riffvalley.es' }),
    );

    await expect(service.verifyToken('valid-turnstile-token')).resolves.toBe(
      undefined,
    );
  });

  it('rejects a valid token issued for a hostname outside the configured list', async () => {
    configValues[CLOUDFLARE_TURNSTILE_EXPECTED_HOSTNAME] =
      'app.riffvalley.es, beta.riffvalley.es';
    fetchMock.mockResolvedValue(
      siteverifyResponse({ success: true, hostname: 'preview.example' }),
    );

    await expect(
      service.verifyToken('valid-turnstile-token'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('fails closed when the configured hostname list has no entries', async () => {
    configValues[CLOUDFLARE_TURNSTILE_EXPECTED_HOSTNAME] = ' , ';
    fetchMock.mockResolvedValue(
      siteverifyResponse({ success: true, hostname: expectedHostname }),
    );

    await expect(
      service.verifyToken('valid-turnstile-token'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an invalid token without exposing the token or secret', async () => {
    fetchMock.mockResolvedValue(
      siteverifyResponse({
        success: false,
        'error-codes': ['invalid-input-response'],
      }),
    );

    const error = await service
      .verifyToken('invalid-turnstile-token')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BadRequestException);
    if (!(error instanceof BadRequestException)) {
      throw new Error('Expected BadRequestException');
    }
    expect(error.getStatus()).toBe(400);
    const responseText = JSON.stringify(error.getResponse());
    expect(responseText).not.toContain('invalid-turnstile-token');
    expect(responseText).not.toContain(secret);
  });

  it('rejects an expired or already used token reported as timeout-or-duplicate', async () => {
    fetchMock.mockResolvedValue(
      siteverifyResponse({
        success: false,
        'error-codes': ['timeout-or-duplicate'],
      }),
    );

    await expect(
      service.verifyToken('reused-turnstile-token'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a valid token issued for an unexpected hostname', async () => {
    fetchMock.mockResolvedValue(
      siteverifyResponse({ success: true, hostname: 'unexpected.example' }),
    );

    await expect(
      service.verifyToken('valid-turnstile-token'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a successful Siteverify response without a hostname when one is expected', async () => {
    fetchMock.mockResolvedValue(siteverifyResponse({ success: true }));

    await expect(
      service.verifyToken('valid-turnstile-token'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('fails closed when Siteverify cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    await expect(
      service.verifyToken('valid-turnstile-token'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('fails closed when the Siteverify request times out', async () => {
    const timeoutError = new Error('The operation was aborted due to timeout');
    timeoutError.name = 'TimeoutError';
    fetchMock.mockRejectedValue(timeoutError);

    await expect(
      service.verifyToken('valid-turnstile-token'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it.each([undefined, '', '   '])(
    'fails closed without calling Cloudflare when the secret is not configured (%p)',
    async (configuredSecret) => {
      if (configuredSecret === undefined) {
        delete configValues[CLOUDFLARE_TURNSTILE_SECRET_KEY];
      } else {
        configValues[CLOUDFLARE_TURNSTILE_SECRET_KEY] = configuredSecret;
      }

      await expect(
        service.verifyToken('valid-turnstile-token'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each(['', '   ', 'a'.repeat(2049)])(
    'rejects a missing, blank or oversized token before calling Cloudflare',
    async (token) => {
      await expect(service.verifyToken(token)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('fails closed on a non-success HTTP response from Siteverify', async () => {
    fetchMock.mockResolvedValue(siteverifyResponse({ success: true }, 502));

    await expect(
      service.verifyToken('valid-turnstile-token'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('fails closed on an invalid JSON response from Siteverify', async () => {
    fetchMock.mockResolvedValue(
      new Response('not-json', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(
      service.verifyToken('valid-turnstile-token'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('fails closed on a malformed Siteverify payload', async () => {
    fetchMock.mockResolvedValue(
      siteverifyResponse({ success: 'true', hostname: expectedHostname }),
    );

    await expect(
      service.verifyToken('valid-turnstile-token'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it.each([
    'internal-error',
    'invalid-input-secret',
    'missing-input-secret',
    'sitekey-secret-mismatch',
    'bad-request',
  ])(
    'treats Cloudflare service error %s as unavailable instead of a token rejection',
    async (errorCode) => {
      fetchMock.mockResolvedValue(
        siteverifyResponse({
          success: false,
          'error-codes': [errorCode],
        }),
      );

      await expect(
        service.verifyToken('valid-turnstile-token'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    },
  );
});
