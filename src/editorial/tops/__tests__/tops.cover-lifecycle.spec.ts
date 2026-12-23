import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { Top } from '../entities/top.entity';
import { TopsService } from '../tops.service';

const topId = '00000000-0000-4000-8000-000000000001';
const discId = '00000000-0000-4000-8000-000000000002';
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const oldKey = 'tops/reels/' + topId + '/old.webp';

type CoverUpdate = { coverKey?: string | null };

function makeTop(coverKey: string | null = null): Top {
  return {
    id: topId,
    title: 'Top',
    discId,
    disc: {
      id: discId,
      name: 'Album',
      image: null,
      artist: { name: 'Artist' },
    } as Top['disc'],
    date: '2026-02-28',
    editionYear: 2026,
    articleUrl: null,
    instagramUrl: null,
    coverKey,
    isPublished: false,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  };
}

function recordValue(record: unknown, key: string): unknown {
  if (typeof record !== 'object' || record === null) return undefined;
  return Reflect.get(record, key);
}

function expectedCoverKey(where: unknown): string | null | undefined {
  const value = recordValue(where, 'coverKey');
  if (typeof value === 'string') return value;
  if (recordValue(value, '_type') === 'isNull') return null;
  return undefined;
}

function coverFile(
  buffer = jpeg,
  mimetype = 'image/jpeg',
): Express.Multer.File {
  return {
    fieldname: 'file',
    originalname: 'client-name-is-ignored.jpg',
    encoding: '7bit',
    mimetype,
    size: buffer.length,
    buffer,
  } as Express.Multer.File;
}

describe('Tops cover lifecycle', () => {
  let state: { top: Top | null };
  let repository: {
    findOneBy: jest.Mock<Promise<Top | null>, [{ id: string }]>;
    update: jest.Mock<Promise<{ affected: number }>, [unknown, CoverUpdate]>;
    delete: jest.Mock<Promise<{ affected: number }>, [unknown]>;
    existsBy: jest.Mock<Promise<boolean>, [unknown]>;
    createQueryBuilder: jest.Mock;
  };
  let r2: {
    uploadObject: jest.Mock<Promise<string>, [string, Buffer, string]>;
    deleteObject: jest.Mock<Promise<void>, [string]>;
    resolvePublicUrl: jest.Mock<string, [string]>;
  };
  let service: TopsService;

  beforeEach(() => {
    state = { top: makeTop() };
    repository = {
      findOneBy: jest.fn<Promise<Top | null>, [{ id: string }]>(
        async (where) => (where.id === topId ? state.top : null),
      ),
      update: jest.fn(async (where, values) => {
        const top = state.top;
        if (!top || top.id !== recordValue(where, 'id')) {
          return { affected: 0 };
        }
        if (top.coverKey !== expectedCoverKey(where)) {
          return { affected: 0 };
        }
        state.top = { ...top, ...values };
        return { affected: 1 };
      }),
      delete: jest.fn(async (where) => {
        const top = state.top;
        if (
          !top ||
          top.id !== recordValue(where, 'id') ||
          top.coverKey !== expectedCoverKey(where)
        ) {
          return { affected: 0 };
        }
        state.top = null;
        return { affected: 1 };
      }),
      existsBy: jest.fn(async (where) => {
        return state.top?.coverKey === recordValue(where, 'coverKey');
      }),
      createQueryBuilder: jest.fn(() => ({
        leftJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getOne: jest.fn(async () => state.top),
      })),
    };
    r2 = {
      uploadObject: jest.fn<Promise<string>, [string, Buffer, string]>(
        async () => 'https://cdn.test/ignored',
      ),
      deleteObject: jest.fn().mockResolvedValue(undefined),
      resolvePublicUrl: jest.fn((key) => 'https://cdn.test/' + key),
    };
    service = new TopsService(repository as never, {} as never, r2 as never);
  });

  it('uploads an initial cover under a backend-generated key and returns its URL', async () => {
    const result = await service.uploadCover(topId, coverFile());
    const [key, body, contentType] = r2.uploadObject.mock.calls[0];

    expect(key).toMatch(
      new RegExp('^tops/reels/' + topId + '/[0-9a-f-]{36}\\.jpg$'),
    );
    expect(body).toBe(jpeg);
    expect(contentType).toBe('image/jpeg');
    expect(state.top?.coverKey).toBe(key);
    expect(result.reelCoverUrl).toBe('https://cdn.test/' + key);
    expect(result).not.toHaveProperty('coverKey');
    expect(r2.deleteObject).not.toHaveBeenCalled();
  });

  it('checks top existence before calling R2', async () => {
    state.top = null;

    await expect(
      service.uploadCover(topId, coverFile()),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(r2.uploadObject).not.toHaveBeenCalled();
  });

  it('replaces a cover only after upload and removes the old key after persistence', async () => {
    state.top = makeTop(oldKey);
    const events: string[] = [];
    r2.uploadObject.mockImplementation(async (key) => {
      events.push('upload:' + key);
      return 'ignored';
    });
    repository.update.mockImplementation(async (where, values) => {
      if (state.top?.coverKey !== expectedCoverKey(where)) {
        return { affected: 0 };
      }
      state.top = { ...state.top, ...values };
      events.push('persist:' + values.coverKey);
      return { affected: 1 };
    });
    r2.deleteObject.mockImplementation(async (key) => {
      events.push('delete:' + key);
    });

    const result = await service.uploadCover(topId, coverFile());
    const newKey = state.top?.coverKey;

    expect(newKey).not.toBe(oldKey);
    expect(events[0]).toMatch(/^upload:/);
    expect(events[1]).toBe('persist:' + newKey);
    expect(events[2]).toBe('delete:' + oldKey);
    expect(result.reelCoverUrl).toBe('https://cdn.test/' + newKey);
  });

  it('does not change PostgreSQL if upload fails', async () => {
    state.top = makeTop(oldKey);
    const uploadError = new Error('R2 unavailable');
    r2.uploadObject.mockRejectedValue(uploadError);

    await expect(service.uploadCover(topId, coverFile())).rejects.toBe(
      uploadError,
    );
    expect(repository.update).not.toHaveBeenCalled();
    expect(state.top?.coverKey).toBe(oldKey);
  });

  it('compensates a new upload when persisting its key fails', async () => {
    const persistError = new Error('PostgreSQL unavailable');
    repository.update.mockRejectedValue(persistError);

    await expect(service.uploadCover(topId, coverFile())).rejects.toBe(
      persistError,
    );
    expect(r2.deleteObject).toHaveBeenCalledWith(
      expect.stringMatching(
        new RegExp('^tops/reels/' + topId + '/[0-9a-f-]{36}\\.jpg$'),
      ),
    );
    expect(state.top?.coverKey).toBeNull();
  });

  it('preserves the prior reference when a replacement persistence fails', async () => {
    state.top = makeTop(oldKey);
    repository.update.mockRejectedValue(new Error('PostgreSQL unavailable'));

    await expect(service.uploadCover(topId, coverFile())).rejects.toThrow(
      'PostgreSQL unavailable',
    );

    expect(state.top?.coverKey).toBe(oldKey);
    expect(r2.deleteObject).toHaveBeenCalledTimes(1);
    expect(r2.deleteObject).not.toHaveBeenCalledWith(oldKey);
  });

  it('logs failed compensation without hiding the persistence error', async () => {
    const persistError = new Error('PostgreSQL unavailable');
    repository.update.mockRejectedValue(persistError);
    r2.deleteObject.mockRejectedValue(new Error('R2 cleanup denied'));
    const errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await expect(service.uploadCover(topId, coverFile())).rejects.toBe(
      persistError,
    );
    expect(errorLog).toHaveBeenCalledWith(
      expect.stringContaining('upload compensation'),
    );
    errorLog.mockRestore();
  });

  it('keeps the new reference and returns success if old-object cleanup fails', async () => {
    state.top = makeTop(oldKey);
    r2.deleteObject.mockRejectedValue(new Error('R2 cleanup denied'));
    const errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    const result = await service.uploadCover(topId, coverFile());

    expect(state.top?.coverKey).not.toBe(oldKey);
    expect(result.reelCoverUrl).toContain(state.top?.coverKey);
    expect(errorLog).toHaveBeenCalledWith(
      expect.stringContaining('replaced cover cleanup'),
    );
    errorLog.mockRestore();
  });

  it('clears and deletes a cover, and is idempotent when there is no cover', async () => {
    state.top = makeTop(oldKey);
    const result = await service.removeCover(topId);

    expect(state.top?.coverKey).toBeNull();
    expect(r2.deleteObject).toHaveBeenCalledWith(oldKey);
    expect(result.reelCoverUrl).toBeNull();

    jest.clearAllMocks();
    const emptyResult = await service.removeCover(topId);
    expect(emptyResult.reelCoverUrl).toBeNull();
    expect(repository.update).not.toHaveBeenCalled();
    expect(r2.deleteObject).not.toHaveBeenCalled();
  });

  it('does not restore the reference or fail when removing an object fails', async () => {
    state.top = makeTop(oldKey);
    r2.deleteObject.mockRejectedValue(new Error('R2 cleanup denied'));
    const errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    const result = await service.removeCover(topId);

    expect(state.top?.coverKey).toBeNull();
    expect(result.reelCoverUrl).toBeNull();
    expect(errorLog).toHaveBeenCalledWith(
      expect.stringContaining('cover removal cleanup'),
    );
    errorLog.mockRestore();
  });

  it('does not delete the object if removing its database reference fails', async () => {
    state.top = makeTop(oldKey);
    repository.update.mockRejectedValue(new Error('PostgreSQL unavailable'));

    await expect(service.removeCover(topId)).rejects.toThrow(
      'PostgreSQL unavailable',
    );
    expect(state.top?.coverKey).toBe(oldKey);
    expect(r2.deleteObject).not.toHaveBeenCalled();
  });

  it('deletes a top before cleaning its cover and skips R2 when no cover exists', async () => {
    state.top = makeTop(oldKey);
    const events: string[] = [];
    repository.delete.mockImplementation(async (where) => {
      if (state.top?.coverKey !== expectedCoverKey(where)) {
        return { affected: 0 };
      }
      state.top = null;
      events.push('delete-row');
      return { affected: 1 };
    });
    r2.deleteObject.mockImplementation(async () => {
      events.push('delete-object');
    });

    await service.remove(topId);
    expect(events).toEqual(['delete-row', 'delete-object']);
    expect(state.top).toBeNull();

    state.top = makeTop();
    jest.clearAllMocks();
    await service.remove(topId);
    expect(r2.deleteObject).not.toHaveBeenCalled();
  });

  it('keeps the cover when deleting the PostgreSQL row fails', async () => {
    state.top = makeTop(oldKey);
    repository.delete.mockRejectedValue(new Error('PostgreSQL unavailable'));

    await expect(service.remove(topId)).rejects.toThrow(
      'PostgreSQL unavailable',
    );
    expect(r2.deleteObject).not.toHaveBeenCalled();
    expect(state.top?.coverKey).toBe(oldKey);
  });

  it('logs post-delete R2 failure while keeping the delete successful', async () => {
    state.top = makeTop(oldKey);
    r2.deleteObject.mockRejectedValue(new Error('R2 cleanup denied'));
    const errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await expect(service.remove(topId)).resolves.toBeUndefined();
    expect(state.top).toBeNull();
    expect(errorLog).toHaveBeenCalledWith(
      expect.stringContaining('Top deletion cleanup'),
    );
    errorLog.mockRestore();
  });

  it('retries compare-and-swap updates and never deletes a key still referenced', async () => {
    const activeConcurrentKey = 'tops/reels/' + topId + '/concurrent.webp';
    let updateAttempt = 0;
    repository.update.mockImplementation(async (where, values) => {
      updateAttempt += 1;
      if (updateAttempt === 1) {
        state.top = { ...state.top!, coverKey: activeConcurrentKey };
        return { affected: 0 };
      }
      if (state.top?.coverKey !== expectedCoverKey(where)) {
        return { affected: 0 };
      }
      state.top = { ...state.top, ...values };
      return { affected: 1 };
    });
    repository.existsBy.mockImplementation(
      async (where) => recordValue(where, 'coverKey') === activeConcurrentKey,
    );

    await service.uploadCover(topId, coverFile());

    expect(updateAttempt).toBe(2);
    expect(r2.deleteObject).not.toHaveBeenCalledWith(activeConcurrentKey);
  });

  it('serializes competing replacements through compare-and-swap and preserves the final reference', async () => {
    state.top = makeTop(oldKey);
    let startedUploads = 0;
    let releaseUploads: (() => void) | undefined;
    const allUploadsStarted = new Promise<void>((resolve) => {
      releaseUploads = resolve;
    });
    r2.uploadObject.mockImplementation(async () => {
      startedUploads += 1;
      if (startedUploads === 2) releaseUploads?.();
      await allUploadsStarted;
      return 'ignored';
    });

    const [first, second] = await Promise.all([
      service.uploadCover(topId, coverFile()),
      service.uploadCover(topId, coverFile()),
    ]);

    const currentKey = state.top?.coverKey;
    expect(currentKey).not.toBe(oldKey);
    expect([first.reelCoverUrl, second.reelCoverUrl]).toContain(
      'https://cdn.test/' + currentKey,
    );
    expect(r2.deleteObject).not.toHaveBeenCalledWith(currentKey);
    expect(r2.deleteObject).toHaveBeenCalledWith(oldKey);
  });

  it('does not let a racing upload delete the key after a concurrent cover removal', async () => {
    state.top = makeTop(oldKey);
    let releaseUpload: (() => void) | undefined;
    let signalUploadStarted: (() => void) | undefined;
    const uploadStarted = new Promise<void>((resolve) => {
      signalUploadStarted = resolve;
    });
    const uploadGate = new Promise<void>((resolve) => {
      releaseUpload = resolve;
    });
    r2.uploadObject.mockImplementation(async () => {
      signalUploadStarted?.();
      await uploadGate;
      return 'ignored';
    });

    const pendingUpload = service.uploadCover(topId, coverFile());
    await uploadStarted;
    await service.removeCover(topId);
    releaseUpload?.();
    await pendingUpload;

    expect(state.top?.coverKey).not.toBeNull();
    expect(r2.deleteObject).toHaveBeenCalledWith(oldKey);
    expect(r2.deleteObject).not.toHaveBeenCalledWith(state.top?.coverKey);
  });

  it('compensates a racing upload when the top is deleted before its key is stored', async () => {
    let releaseUpload: (() => void) | undefined;
    let signalUploadStarted: (() => void) | undefined;
    const uploadStarted = new Promise<void>((resolve) => {
      signalUploadStarted = resolve;
    });
    const uploadGate = new Promise<void>((resolve) => {
      releaseUpload = resolve;
    });
    r2.uploadObject.mockImplementation(async () => {
      signalUploadStarted?.();
      await uploadGate;
      return 'ignored';
    });

    const pendingUpload = service.uploadCover(topId, coverFile());
    await uploadStarted;
    await service.remove(topId);
    releaseUpload?.();

    await expect(pendingUpload).rejects.toBeInstanceOf(NotFoundException);
    expect(state.top).toBeNull();
    expect(r2.deleteObject).toHaveBeenCalledTimes(1);
    expect(r2.deleteObject.mock.calls[0][0]).toMatch(/^tops\/reels\//);
  });

  it('returns a conflict after repeated compare-and-swap contention and compensates the upload', async () => {
    repository.update.mockResolvedValue({ affected: 0 });

    await expect(
      service.uploadCover(topId, coverFile()),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(r2.deleteObject).toHaveBeenCalledTimes(1);
  });
});
