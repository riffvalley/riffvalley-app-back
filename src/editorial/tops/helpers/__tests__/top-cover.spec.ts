import { BadRequestException } from '@nestjs/common';
import {
  createTopCoverKey,
  resolveTopCoverFormat,
  TOP_COVER_MAX_BYTES,
  TopCoverFormat,
} from '../top-cover';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const webp = Buffer.from('RIFF0000WEBP', 'ascii');

describe('Top cover validation and keys', () => {
  it.each([
    [jpeg, 'image/jpeg', 'jpg'],
    [png, 'image/png', 'png'],
    [webp, 'image/webp', 'webp'],
  ])('accepts a matching %s signature', (buffer, mimeType, extension) => {
    expect(resolveTopCoverFormat(buffer, mimeType, buffer.length)).toEqual({
      mimeType,
      extension,
    });
  });

  it('rejects empty files, oversized files, unsupported MIME types, and mismatched signatures', () => {
    expect(() =>
      resolveTopCoverFormat(Buffer.alloc(0), 'image/jpeg', 0),
    ).toThrow(BadRequestException);
    expect(() =>
      resolveTopCoverFormat(
        Buffer.alloc(1),
        'image/jpeg',
        TOP_COVER_MAX_BYTES + 1,
      ),
    ).toThrow(BadRequestException);
    expect(() => resolveTopCoverFormat(jpeg, 'image/gif', jpeg.length)).toThrow(
      BadRequestException,
    );
    expect(() => resolveTopCoverFormat(png, 'image/jpeg', png.length)).toThrow(
      BadRequestException,
    );
  });

  it('generates unique safe keys under the top-specific path using the validated extension', () => {
    const format: TopCoverFormat = {
      mimeType: 'image/webp',
      extension: 'webp',
    };
    const first = createTopCoverKey('top-id', format);
    const second = createTopCoverKey('top-id', format);

    expect(first).toMatch(/^tops\/reels\/top-id\/[0-9a-f-]{36}\.webp$/);
    expect(second).not.toBe(first);
  });
});
