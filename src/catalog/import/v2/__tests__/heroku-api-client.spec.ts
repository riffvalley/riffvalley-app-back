import { ConfigService } from '@nestjs/config';
import {
  HerokuApiClient,
  HerokuApiError,
} from '../heroku/heroku-api-client.service';

const TOKEN = 'test-token';
const APP = 'riffvalley-test';

function createClient(env: Record<string, string> = {}) {
  const config = new ConfigService({
    IMPORT_WORKER_HEROKU_ENABLED: 'true',
    IMPORT_WORKER_HEROKU_API_TOKEN: TOKEN,
    IMPORT_WORKER_HEROKU_APP: APP,
    ...env,
  });
  return new HerokuApiClient(config);
}

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

describe('HerokuApiClient', () => {
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('is disabled without full configuration', () => {
    expect(
      createClient({ IMPORT_WORKER_HEROKU_ENABLED: 'false' }).isEnabled(),
    ).toBe(false);
    expect(
      createClient({ IMPORT_WORKER_HEROKU_API_TOKEN: '' }).isEnabled(),
    ).toBe(false);
    expect(createClient({ IMPORT_WORKER_HEROKU_APP: '  ' }).isEnabled()).toBe(
      false,
    );
    expect(createClient().isEnabled()).toBe(true);
  });

  it('reads the formation with versioned headers and a bearer token', async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse(200, [{ type: 'worker', quantity: 0, size: 'basic' }]),
    );

    const formation = await createClient().getFormation();

    expect(formation).toEqual([{ type: 'worker', quantity: 0, size: 'basic' }]);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.heroku.com/apps/${APP}/formation`);
    const headers = init.headers as Record<string, string>;
    expect(headers['Accept']).toBe('application/vnd.heroku+json; version=3');
    expect(headers['Authorization']).toBe(`Bearer ${TOKEN}`);
  });

  it('scales the formation with a PATCH updates payload', async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse(200, [{ type: 'worker', quantity: 1, size: 'basic' }]),
    );

    const formation = await createClient().setFormationQuantity('worker', 1);

    expect(formation).toEqual([{ type: 'worker', quantity: 1, size: 'basic' }]);
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('PATCH');
    expect(init.body).toBe(
      JSON.stringify({ updates: [{ type: 'worker', quantity: 1 }] }),
    );
  });

  it('maps auth failures without leaking the token', async () => {
    fetchSpy.mockResolvedValue(jsonResponse(401, { message: 'denied' }));

    const error = await createClient()
      .getFormation()
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(HerokuApiError);
    expect((error as HerokuApiError).kind).toBe('auth');
    expect((error as Error).message).not.toContain(TOKEN);
  });

  it('maps timeouts and unreachable hosts', async () => {
    const timeout = new Error('The operation was aborted');
    timeout.name = 'TimeoutError';
    fetchSpy.mockRejectedValueOnce(timeout);

    await expect(createClient().getFormation()).rejects.toMatchObject({
      kind: 'timeout',
    });

    fetchSpy.mockRejectedValueOnce(new Error('socket hang up'));
    await expect(createClient().getFormation()).rejects.toMatchObject({
      kind: 'unreachable',
    });
  });

  it('rejects invalid payloads and failing updates', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse(200, { formation: [] }));
    await expect(createClient().getFormation()).rejects.toMatchObject({
      kind: 'http',
    });

    fetchSpy.mockResolvedValueOnce(
      jsonResponse(422, { message: 'no such type' }),
    );
    await expect(
      createClient().setFormationQuantity('nope', 1),
    ).rejects.toMatchObject({ kind: 'http', status: 422 });
  });

  it('refuses to call Heroku when disabled', async () => {
    const client = createClient({ IMPORT_WORKER_HEROKU_ENABLED: 'false' });

    await expect(client.getFormation()).rejects.toMatchObject({
      kind: 'disabled',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
