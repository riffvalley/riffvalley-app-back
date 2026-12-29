import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type HerokuApiErrorKind =
  | 'disabled'
  | 'auth'
  | 'not-found'
  | 'timeout'
  | 'unreachable'
  | 'http';

export class HerokuApiError extends Error {
  readonly kind: HerokuApiErrorKind;
  readonly status: number | null;

  constructor(kind: HerokuApiErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'HerokuApiError';
    this.kind = kind;
    this.status = status ?? null;
  }
}

export type HerokuFormationEntry = {
  type: string;
  quantity: number;
  size: string;
};

export type HerokuDynoInfo = {
  type: string;
  state: string;
  createdAt: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toFormationEntry(value: unknown): HerokuFormationEntry | null {
  if (!isRecord(value)) return null;
  if (typeof value['type'] !== 'string') return null;
  if (typeof value['quantity'] !== 'number') return null;
  return {
    type: value['type'],
    quantity: value['quantity'],
    size: typeof value['size'] === 'string' ? value['size'] : '',
  };
}

function toFormationList(value: unknown): HerokuFormationEntry[] | null {
  if (!Array.isArray(value)) return null;
  const entries: HerokuFormationEntry[] = [];
  for (const item of value) {
    const entry = toFormationEntry(item);
    if (!entry) return null;
    entries.push(entry);
  }
  return entries;
}

function toDynoInfo(value: unknown): HerokuDynoInfo | null {
  if (!isRecord(value)) return null;
  if (typeof value['type'] !== 'string') return null;
  return {
    type: value['type'],
    state: typeof value['state'] === 'string' ? value['state'] : '',
    createdAt:
      typeof value['created_at'] === 'string' ? value['created_at'] : null,
  };
}

const HEROKU_API_BASE = 'https://api.heroku.com';
const HEROKU_API_VERSION = 'application/vnd.heroku+json; version=3';
const MAX_BODY_SNIPPET = 200;

/**
 * Minimal Heroku Platform API client for the V2 import worker dyno.
 * No new dependencies: uses the global fetch available in Node 24.
 * The API token is only ever sent in the Authorization header and is
 * never included in error messages, logs or responses.
 */
@Injectable()
export class HerokuApiClient {
  constructor(private readonly configService: ConfigService) {}

  isEnabled(): boolean {
    return (
      this.configService.get<string>('IMPORT_WORKER_HEROKU_ENABLED') ===
        'true' &&
      this.apiToken() !== null &&
      this.appName() !== null
    );
  }

  async getFormation(): Promise<HerokuFormationEntry[]> {
    const { appName, headers } = this.requireConfig();
    const body = await this.request(
      `${HEROKU_API_BASE}/apps/${encodeURIComponent(appName)}/formation`,
      { headers },
    );
    const entries = toFormationList(body);
    if (!entries) {
      throw new HerokuApiError('http', 'Heroku formation response was invalid');
    }
    return entries;
  }

  async setFormationQuantity(
    processType: string,
    quantity: number,
  ): Promise<HerokuFormationEntry[]> {
    const { appName, headers } = this.requireConfig();
    const body = await this.request(
      `${HEROKU_API_BASE}/apps/${encodeURIComponent(appName)}/formation`,
      {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates: [{ type: processType, quantity }] }),
      },
    );
    const entries = toFormationList(body);
    if (!entries) {
      throw new HerokuApiError(
        'http',
        'Heroku formation update response was invalid',
      );
    }
    return entries;
  }

  async getDynos(): Promise<HerokuDynoInfo[]> {
    const { appName, headers } = this.requireConfig();
    const body = await this.request(
      `${HEROKU_API_BASE}/apps/${encodeURIComponent(appName)}/dynos`,
      { headers },
    );
    if (!Array.isArray(body)) {
      throw new HerokuApiError('http', 'Heroku dynos response was invalid');
    }
    const dynos: HerokuDynoInfo[] = [];
    for (const item of body) {
      const dyno = toDynoInfo(item);
      if (!dyno) {
        throw new HerokuApiError('http', 'Heroku dynos response was invalid');
      }
      dynos.push(dyno);
    }
    return dynos;
  }

  private apiToken(): string | null {
    const token = this.configService.get<string>(
      'IMPORT_WORKER_HEROKU_API_TOKEN',
    );
    return token && token.trim() !== '' ? token : null;
  }

  private appName(): string | null {
    const app = this.configService.get<string>('IMPORT_WORKER_HEROKU_APP');
    return app && app.trim() !== '' ? app.trim() : null;
  }

  private requestTimeoutMs(): number {
    const configured = this.configService.get<string>(
      'IMPORT_WORKER_HEROKU_REQUEST_TIMEOUT_MS',
    );
    const parsed = Number(configured ?? '');
    if (Number.isSafeInteger(parsed) && parsed >= 1000 && parsed <= 60000) {
      return parsed;
    }
    return 10_000;
  }

  private requireConfig(): {
    appName: string;
    headers: Record<string, string>;
  } {
    if (!this.isEnabled()) {
      throw new HerokuApiError(
        'disabled',
        'Heroku worker integration is not configured',
      );
    }
    const token = this.apiToken();
    const appName = this.appName();
    if (!token || !appName) {
      throw new HerokuApiError(
        'disabled',
        'Heroku worker integration is not configured',
      );
    }
    return {
      appName,
      headers: {
        Accept: HEROKU_API_VERSION,
        Authorization: `Bearer ${token}`,
      },
    };
  }

  private async request(url: string, init: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(this.requestTimeoutMs()),
      });
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new HerokuApiError('timeout', 'Heroku API request timed out');
      }
      throw new HerokuApiError(
        'unreachable',
        'Heroku API could not be reached',
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new HerokuApiError(
        'auth',
        `Heroku API rejected the credentials (status ${response.status})`,
        response.status,
      );
    }
    if (response.status === 404) {
      throw new HerokuApiError(
        'not-found',
        'Heroku app or formation was not found',
        response.status,
      );
    }
    if (!response.ok) {
      const snippet = (await response.text()).slice(0, MAX_BODY_SNIPPET);
      throw new HerokuApiError(
        'http',
        `Heroku API request failed (status ${response.status}) ${snippet}`,
        response.status,
      );
    }
    if (response.status === 204) return [];
    return (await response.json()) as unknown;
  }
}
