import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

export const TOP_COVER_MAX_BYTES = 2 * 1024 * 1024;

export type TopCoverFormat = {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: 'jpg' | 'png' | 'webp';
};

const COVER_FORMATS: Record<string, TopCoverFormat> = {
  'image/jpeg': { mimeType: 'image/jpeg', extension: 'jpg' },
  'image/png': { mimeType: 'image/png', extension: 'png' },
  'image/webp': { mimeType: 'image/webp', extension: 'webp' },
};

export function resolveTopCoverFormat(
  buffer: Buffer,
  declaredMimeType: string,
  declaredSize: number,
): TopCoverFormat {
  if (declaredSize <= 0 || buffer.length <= 0) {
    throw new BadRequestException('Image file must not be empty');
  }
  if (
    declaredSize > TOP_COVER_MAX_BYTES ||
    buffer.length > TOP_COVER_MAX_BYTES
  ) {
    throw new BadRequestException('Image file exceeds the 2 MiB limit');
  }

  const format = COVER_FORMATS[declaredMimeType];
  if (!format) {
    throw new BadRequestException('Image must be JPEG, PNG, or WebP');
  }

  if (!hasMatchingSignature(buffer, format.mimeType)) {
    throw new BadRequestException(
      'Image content does not match the declared MIME type',
    );
  }

  return format;
}

export function createTopCoverKey(
  topId: string,
  format: TopCoverFormat,
): string {
  return `tops/reels/${topId}/${randomUUID()}.${format.extension}`;
}

function hasMatchingSignature(
  buffer: Buffer,
  mimeType: TopCoverFormat['mimeType'],
): boolean {
  if (mimeType === 'image/jpeg') {
    return (
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    );
  }

  if (mimeType === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    );
  }

  return (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  );
}
