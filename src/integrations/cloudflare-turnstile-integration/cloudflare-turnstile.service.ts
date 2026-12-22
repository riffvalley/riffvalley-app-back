import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const CLOUDFLARE_TURNSTILE_SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const CLOUDFLARE_TURNSTILE_SECRET_KEY =
  'CLOUDFLARE_TURNSTILE_SECRET_KEY';
export const CLOUDFLARE_TURNSTILE_EXPECTED_HOSTNAME =
  'CLOUDFLARE_TURNSTILE_EXPECTED_HOSTNAME';

const SITEVERIFY_TIMEOUT_MS = 5_000;
const TURNSTILE_TOKEN_MAX_LENGTH = 2048;
const SERVICE_ERROR_CODES = new Set([
  'bad-request',
  'internal-error',
  'invalid-input-secret',
  'missing-input-secret',
  'sitekey-secret-mismatch',
]);

type SiteverifyResult = {
  success: boolean;
  hostname?: string;
  errorCodes: string[];
};

@Injectable()
export class CloudflareTurnstileService {
  constructor(private readonly configService: ConfigService) {}

  async verifyToken(token: string): Promise<void> {
    const secret = this.configService
      .get<string>(CLOUDFLARE_TURNSTILE_SECRET_KEY)
      ?.trim();
    if (!secret) {
      throw this.verificationUnavailable();
    }

    const normalizedToken = typeof token === 'string' ? token.trim() : '';
    if (
      !normalizedToken ||
      normalizedToken.length > TURNSTILE_TOKEN_MAX_LENGTH
    ) {
      throw this.invalidToken();
    }

    const expectedHostnames = this.expectedHostnames();
    let response: Response;
    try {
      response = await fetch(CLOUDFLARE_TURNSTILE_SITEVERIFY_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          secret,
          response: normalizedToken,
        }),
        signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
      });
    } catch {
      throw this.verificationUnavailable();
    }

    if (!response.ok) {
      throw this.verificationUnavailable();
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw this.verificationUnavailable();
    }

    const result = parseSiteverifyResponse(payload);
    if (!result) {
      throw this.verificationUnavailable();
    }

    if (!result.success) {
      if (result.errorCodes.some((code) => SERVICE_ERROR_CODES.has(code))) {
        throw this.verificationUnavailable();
      }
      throw this.invalidToken();
    }

    if (expectedHostnames !== null) {
      const actualHostname = result.hostname?.trim().toLowerCase();
      if (!actualHostname || !expectedHostnames.includes(actualHostname)) {
        throw this.invalidToken();
      }
    }
  }

  private expectedHostnames(): string[] | null {
    const configured = this.configService
      .get<string>(CLOUDFLARE_TURNSTILE_EXPECTED_HOSTNAME)
      ?.trim();
    if (!configured) return null;
    return configured
      .toLowerCase()
      .split(',')
      .map((hostname) => hostname.trim())
      .filter((hostname) => hostname.length > 0);
  }

  private invalidToken(): BadRequestException {
    return new BadRequestException('Verification token is not valid');
  }

  private verificationUnavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException(
      'Verification service is not available',
    );
  }
}

function parseSiteverifyResponse(payload: unknown): SiteverifyResult | null {
  const record = asRecord(payload);
  if (!record || typeof record.success !== 'boolean') return null;
  return {
    success: record.success,
    hostname: typeof record.hostname === 'string' ? record.hostname : undefined,
    errorCodes: parseErrorCodes(record['error-codes']),
  };
}

function parseErrorCodes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
