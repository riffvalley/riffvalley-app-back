import { INestApplication, ValidationPipe } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import * as request from 'supertest';
import { Disc } from '../../../catalog/discs/entities/disc.entity';
import { UsersService } from '../../../identity/users/users.service';
import { Top } from '../entities/top.entity';
import { TopsController } from '../tops.controller';
import { TopPublicView, TopsService } from '../tops.service';

const integrationUrl = process.env.TOPS_B02_PG_INTEGRATION_TEST_URL;
const describePostgres = integrationUrl ? describe : describe.skip;

function safeIntegrationUrl(): string {
  if (!integrationUrl)
    throw new Error('Tops PostgreSQL integration URL required');
  const url = new URL(integrationUrl);
  if (
    process.env.STAGE === 'prod' ||
    !['127.0.0.1', 'localhost', '::1'].includes(url.hostname) ||
    url.pathname !== '/tops_b02_test' ||
    !url.username ||
    !url.password
  ) {
    throw new Error(
      'Tops integration tests require the isolated local tops_b02_test database.',
    );
  }
  return integrationUrl;
}

describePostgres('Tops PostgreSQL service integration', () => {
  let admin: DataSource | undefined;
  let dataSource: DataSource | undefined;
  let app: INestApplication | undefined;
  let schema: string;
  let service: TopsService;
  let resolvePublicUrl: jest.Mock<string, [string]>;
  let uploadObject: jest.Mock<Promise<string>, [string, Buffer, string]>;
  let deleteObject: jest.Mock<Promise<void>, [string]>;
  let artistId: string;
  let secondArtistId: string;
  let discId: string;
  let secondDiscId: string;

  beforeAll(async () => {
    const url = safeIntegrationUrl();
    const options = {
      type: 'postgres' as const,
      url,
      synchronize: false,
      migrationsRun: false,
      logging: false,
    };
    admin = new DataSource(options);
    await admin.initialize();
    await admin.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    schema = `tops_service_${randomUUID().replaceAll('-', '')}`;
    await admin.query(`CREATE SCHEMA "${schema}"`);

    dataSource = new DataSource({
      ...options,
      entities: ['src/**/*.entity.ts'],
      extra: { options: `-c search_path=${schema},public` },
    });
    await dataSource.initialize();
    await dataSource.query(
      'CREATE TABLE "artist" ("id" uuid PRIMARY KEY, "name" varchar(100) NOT NULL)',
    );
    await dataSource.query(
      'CREATE TABLE "disc" ("id" uuid PRIMARY KEY, "name" varchar(100) NOT NULL, "image" text, "artistId" uuid REFERENCES "artist"("id"))',
    );
    await dataSource.query(
      'CREATE TABLE "tops" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "title" text NOT NULL, "discId" uuid NOT NULL, "articleUrl" varchar(500), "date" date NOT NULL, "editionYear" integer NOT NULL CHECK ("editionYear" BETWEEN 2020 AND 9999), "instagramUrl" varchar(500), "coverKey" varchar(1024), "isPublished" boolean NOT NULL DEFAULT false, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(), CONSTRAINT "PK_tops" PRIMARY KEY ("id"), CONSTRAINT "FK_tops_disc" FOREIGN KEY ("discId") REFERENCES "disc"("id") ON DELETE NO ACTION ON UPDATE NO ACTION)',
    );

    artistId = randomUUID();
    secondArtistId = randomUUID();
    discId = randomUUID();
    secondDiscId = randomUUID();
    await dataSource.query(
      'INSERT INTO "artist" ("id", "name") VALUES ($1, $2), ($3, $4)',
      [artistId, 'Artist one', secondArtistId, 'Artist two'],
    );
    await dataSource.query(
      'INSERT INTO "disc" ("id", "name", "image", "artistId") VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)',
      [
        discId,
        'Album one',
        'https://cdn.test/disc.jpg',
        artistId,
        secondDiscId,
        'Album two',
        null,
        secondArtistId,
      ],
    );

    const topsRepository = dataSource.getRepository(Top);
    const discsRepository = dataSource.getRepository(Disc);
    resolvePublicUrl = jest.fn((key) => `https://cdn.test/${key}`);
    uploadObject = jest.fn<Promise<string>, [string, Buffer, string]>(
      async () => 'ignored',
    );
    deleteObject = jest.fn().mockResolvedValue(undefined);
    service = new TopsService(topsRepository, discsRepository, {
      resolvePublicUrl,
      uploadObject,
      deleteObject,
    } as never);

    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [TopsController],
      providers: [
        { provide: TopsService, useValue: service },
        { provide: UsersService, useValue: { findIdentityById: jest.fn() } },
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
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app?.close();
    if (dataSource?.isInitialized) await dataSource.destroy();
    if (admin?.isInitialized) {
      if (schema)
        await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.destroy();
    }
  });

  beforeEach(async () => {
    await dataSource?.query('TRUNCATE TABLE "tops"');
    jest.clearAllMocks();
    uploadObject.mockResolvedValue('ignored');
    deleteObject.mockResolvedValue(undefined);
  });

  async function getAvailableYears(): Promise<number[]> {
    if (!app) throw new Error('Tops integration HTTP application unavailable');
    const response = await request(app.getHttpServer())
      .get('/api/tops/public/years')
      .expect(200);
    return response.body as number[];
  }

  async function getPublicTops(year: number): Promise<TopPublicView[]> {
    if (!app) throw new Error('Tops integration HTTP application unavailable');
    const response = await request(app.getHttpServer())
      .get('/api/tops/public')
      .query({ year })
      .expect(200);
    return response.body as TopPublicView[];
  }

  it('lists distinct edition years and keeps them coherent with the public annual endpoint', async () => {
    expect(await getAvailableYears()).toEqual([]);

    const edition2026PublishedIn2027 = await service.create({
      title: 'Edition 2026 published in 2027',
      discId,
      date: '2027-01-05',
      editionYear: 2026,
    });
    expect(await getAvailableYears()).toEqual([2026]);

    const edition2026PublishedIn2026 = await service.create({
      title: 'Edition 2026 published in 2026',
      discId: secondDiscId,
      date: '2026-12-20',
      editionYear: 2026,
      articleUrl: 'https://riffvalley.es/story',
      instagramUrl: 'https://instagram.com/reel/scheduled',
    });
    const edition2025PublishedIn2026 = await service.create({
      title: 'Edition 2025 published in 2026',
      discId: secondDiscId,
      date: '2026-01-05',
      editionYear: 2025,
    });
    const stablePublishedTop = await service.create({
      title: 'Stable published Top',
      discId,
      date: '2020-01-05',
      editionYear: 2025,
    });
    const stableScheduledTop = await service.create({
      title: 'Stable scheduled Top',
      discId,
      date: '9999-12-31',
      editionYear: 2026,
      articleUrl: 'https://riffvalley.es/scheduled',
      instagramUrl: 'https://instagram.com/reel/scheduled-stable',
    });
    await service.update(edition2026PublishedIn2026.id, { isPublished: true });

    const availableYears = await getAvailableYears();
    expect(availableYears).toEqual([2026, 2025]);

    const publicTopsByYear = new Map<number, TopPublicView[]>();
    for (const year of availableYears) {
      publicTopsByYear.set(year, await getPublicTops(year));
    }
    const edition2026PublicTops = publicTopsByYear.get(2026) ?? [];
    const edition2025PublicTops = publicTopsByYear.get(2025) ?? [];

    expect(edition2026PublicTops.map(({ id }) => id)).toEqual([
      edition2026PublishedIn2026.id,
      edition2026PublishedIn2027.id,
      stableScheduledTop.id,
    ]);
    expect(edition2026PublicTops.every((top) => top.editionYear === 2026)).toBe(
      true,
    );
    expect(
      edition2026PublicTops.find(({ id }) => id === stableScheduledTop.id),
    ).toEqual({
      id: stableScheduledTop.id,
      date: '9999-12-31',
      editionYear: 2026,
      status: 'scheduled',
      title: null,
      discCoverUrl: null,
      articleUrl: null,
      instagramUrl: null,
      reelCoverUrl: null,
    });
    expect(edition2025PublicTops.map(({ id }) => id)).toEqual([
      stablePublishedTop.id,
      edition2025PublishedIn2026.id,
    ]);
    expect(edition2025PublicTops.every((top) => top.editionYear === 2025)).toBe(
      true,
    );
    expect(
      edition2025PublicTops.find(({ id }) => id === stablePublishedTop.id),
    ).toEqual({
      id: stablePublishedTop.id,
      title: 'Stable published Top',
      date: '2020-01-05',
      editionYear: 2025,
      status: 'published',
      discCoverUrl: 'https://cdn.test/disc.jpg',
      articleUrl: null,
      instagramUrl: null,
      reelCoverUrl: null,
    });
    expect(edition2025PublicTops[0]).not.toHaveProperty('isPublished');

    await service.update(edition2026PublishedIn2027.id, {
      date: '2028-01-05',
    });
    expect(await getAvailableYears()).toEqual([2026, 2025]);
    expect((await getPublicTops(2026)).map(({ id }) => id)).toEqual([
      edition2026PublishedIn2026.id,
      edition2026PublishedIn2027.id,
      stableScheduledTop.id,
    ]);

    await service.update(edition2025PublishedIn2026.id, { editionYear: 2024 });
    const changedEditionYears = await getAvailableYears();
    expect(changedEditionYears).toEqual([2026, 2025, 2024]);
    const expectedPublicTopIds = new Map<number, string[]>([
      [
        2026,
        [
          edition2026PublishedIn2026.id,
          edition2026PublishedIn2027.id,
          stableScheduledTop.id,
        ],
      ],
      [2025, [stablePublishedTop.id]],
      [2024, [edition2025PublishedIn2026.id]],
    ]);
    for (const year of changedEditionYears) {
      const publicTops = await getPublicTops(year);
      expect(publicTops.map(({ id }) => id)).toEqual(
        expectedPublicTopIds.get(year),
      );
      expect(publicTops.every((top) => top.editionYear === year)).toBe(true);
    }
    expect((await getPublicTops(2024)).map(({ id }) => id)).toEqual([
      edition2025PublishedIn2026.id,
    ]);

    await service.remove(edition2025PublishedIn2026.id);
    expect(await getAvailableYears()).toEqual([2026, 2025]);
    await service.remove(stablePublishedTop.id);
    expect(await getAvailableYears()).toEqual([2026]);
    await service.remove(edition2026PublishedIn2026.id);
    expect(await getAvailableYears()).toEqual([2026]);
    await service.remove(edition2026PublishedIn2027.id);
    expect(await getAvailableYears()).toEqual([2026]);
    await service.remove(stableScheduledTop.id);
    expect(await getAvailableYears()).toEqual([]);
  });

  it('persists administrative CRUD, filters, ordering, partial changes, and referential errors', async () => {
    const first = await service.create({
      title: 'Spring top',
      discId,
      date: '2026-04-02',
      editionYear: 2026,
    });
    const second = await service.create({
      title: 'Autumn top',
      discId: secondDiscId,
      date: '2026-04-02',
      editionYear: 2026,
    });
    const old = await service.create({
      title: 'Spring archive',
      discId,
      date: '2025-12-31',
      editionYear: 2025,
    });

    expect(await service.findOne(first.id)).toMatchObject({
      id: first.id,
      title: 'Spring top',
      disc: { id: discId, name: 'Album one', artistName: 'Artist one' },
      isPublished: false,
    });
    expect(
      (await service.findAll({ year: '2026' })).map(({ id }) => id),
    ).toEqual([first.id, second.id].sort());
    expect(
      (await service.findAll({ q: 'archive' })).map(({ id }) => id),
    ).toEqual([old.id]);

    await service.update(first.id, {
      discId: secondDiscId,
      date: '2026-04-03',
      editionYear: 2025,
      articleUrl: 'https://riffvalley.es/story',
      instagramUrl: 'https://instagram.com/reel/one',
      isPublished: true,
    });
    await service.update(first.id, { articleUrl: null, instagramUrl: null });
    expect(await service.findOne(first.id)).toMatchObject({
      discId: secondDiscId,
      date: '2026-04-03',
      articleUrl: null,
      instagramUrl: null,
      isPublished: true,
    });
    expect(
      (await service.findAll({ isPublished: 'true' })).map(({ id }) => id),
    ).toEqual([first.id]);
    expect(
      (await service.findAll({ isPublished: 'false' })).map(({ id }) => id),
    ).toEqual([old.id, second.id]);

    await expect(
      dataSource?.query('DELETE FROM "disc" WHERE "id" = $1', [secondDiscId]),
    ).rejects.toMatchObject({ code: '23503' });
    await service.remove(first.id);
    await expect(service.findOne(first.id)).rejects.toMatchObject({
      status: 404,
    });
    expect(
      await dataSource?.query('SELECT "id" FROM "disc" WHERE "id" = $1', [
        secondDiscId,
      ]),
    ).toHaveLength(1);
  });

  it('queries public year bounds deterministically and reveals only by Madrid calendar date', async () => {
    const now = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Madrid',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const [yearText, month, day] = now.split('-');
    const year = Number(yearText);
    const todayTop = await service.create({
      title: 'Today top',
      discId,
      date: now,
      editionYear: year,
    });
    await service.update(todayTop.id, { isPublished: false });
    const confirmedToday = await service.create({
      title: 'Confirmed today',
      discId,
      date: now,
      editionYear: year,
    });
    await service.update(confirmedToday.id, { isPublished: true });
    const tomorrow = new Date(`${now}T12:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const tomorrowDate = `${tomorrow.getUTCFullYear()}-${String(tomorrow.getUTCMonth() + 1).padStart(2, '0')}-${String(tomorrow.getUTCDate()).padStart(2, '0')}`;
    const scheduledTop = await service.create({
      title: 'Secret top',
      discId,
      date: tomorrowDate,
      editionYear: year,
      articleUrl: 'https://riffvalley.es/secret',
      instagramUrl: 'https://instagram.com/reel/secret',
    });
    await service.update(scheduledTop.id, { isPublished: true });
    const unconfirmedTomorrow = await service.create({
      title: 'Unconfirmed future',
      discId,
      date: tomorrowDate,
      editionYear: year,
    });
    await service.update(unconfirmedTomorrow.id, { isPublished: false });

    const beforePublicRead = await dataSource?.query(
      'SELECT "id", "updatedAt" FROM "tops" ORDER BY "id"',
    );
    const rows = await service.findAllPublic({ year });
    expect(rows.map(({ date, id }) => ({ date, id }))).toEqual(
      [
        { date: now, id: todayTop.id },
        { date: now, id: confirmedToday.id },
        { date: tomorrowDate, id: scheduledTop.id },
        { date: tomorrowDate, id: unconfirmedTomorrow.id },
      ].sort(
        (left, right) =>
          left.date.localeCompare(right.date) ||
          left.id.localeCompare(right.id),
      ),
    );
    expect(rows.find(({ id }) => id === todayTop.id)).toMatchObject({
      status: 'published',
      title: 'Today top',
      discCoverUrl: 'https://cdn.test/disc.jpg',
    });
    expect(
      rows
        .filter(({ status }) => status === 'published')
        .map(({ title }) => title)
        .sort(),
    ).toEqual(['Confirmed today', 'Today top']);
    expect(
      rows.filter(({ status }) => status === 'scheduled').map((row) => row),
    ).toEqual(
      [scheduledTop.id, unconfirmedTomorrow.id]
        .map((id) => ({
          id,
          title: null,
          date: tomorrowDate,
          editionYear: year,
          status: 'scheduled',
          discCoverUrl: null,
          articleUrl: null,
          instagramUrl: null,
          reelCoverUrl: null,
        }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    );
    expect(
      await dataSource?.query(
        'SELECT "id", "updatedAt" FROM "tops" ORDER BY "id"',
      ),
    ).toEqual(beforePublicRead);
    expect(resolvePublicUrl).not.toHaveBeenCalled();
    expect(
      (await service.findAllPublic({ year: year + 1 })).every(
        ({ id }) =>
          ![
            todayTop.id,
            confirmedToday.id,
            scheduledTop.id,
            unconfirmedTomorrow.id,
          ].includes(id),
      ),
    ).toBe(true);
    expect(Number(month)).toBeGreaterThanOrEqual(1);
    expect(Number(day)).toBeGreaterThanOrEqual(1);
  });

  it('keeps ordinary field updates intact during image replacement and protects the live key in concurrent replacements', async () => {
    const top = await service.create({
      title: 'Concurrent top',
      discId,
      date: '2026-04-02',
      editionYear: 2026,
    });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const initialFile = {
      fieldname: 'file',
      originalname: 'initial.jpg',
      encoding: '7bit',
      mimetype: 'image/jpeg',
      size: jpeg.length,
      buffer: jpeg,
    } as Express.Multer.File;
    const initialUpload = await service.uploadCover(top.id, initialFile);
    const initialKey = (
      await dataSource?.getRepository(Top).findOneByOrFail({ id: top.id })
    )?.coverKey;
    expect(initialKey).toMatch(new RegExp(`^tops/reels/${top.id}/`));
    expect(initialUpload.reelCoverUrl).toContain(initialKey);
    expect(deleteObject).not.toHaveBeenCalled();

    let releaseUpload: (() => void) | undefined;
    let signalUpload: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      signalUpload = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseUpload = resolve;
    });
    uploadObject.mockImplementation(async () => {
      signalUpload?.();
      await gate;
      return 'ignored';
    });
    const replacement = service.uploadCover(top.id, {
      fieldname: 'file',
      originalname: 'cover.jpg',
      encoding: '7bit',
      mimetype: 'image/jpeg',
      size: jpeg.length,
      buffer: jpeg,
    } as Express.Multer.File);
    await started;
    await service.update(top.id, {
      title: 'Updated concurrently',
      date: '2026-04-03',
      articleUrl: 'https://riffvalley.es/new',
    });
    releaseUpload?.();
    await replacement;

    const replaced = await service.findOne(top.id);
    expect(replaced).toMatchObject({
      title: 'Updated concurrently',
      date: '2026-04-03',
      articleUrl: 'https://riffvalley.es/new',
    });
    const keyAfterOrdinaryUpdate = (
      await dataSource?.getRepository(Top).findOneByOrFail({ id: top.id })
    )?.coverKey;
    expect(keyAfterOrdinaryUpdate).not.toBe(initialKey);

    uploadObject.mockResolvedValue('ignored');
    const secondFile = {
      fieldname: 'file',
      originalname: 'next.jpg',
      encoding: '7bit',
      mimetype: 'image/jpeg',
      size: jpeg.length,
      buffer: jpeg,
    } as Express.Multer.File;
    await Promise.all([
      service.uploadCover(top.id, secondFile),
      service.uploadCover(top.id, secondFile),
    ]);
    const currentKey = (
      await dataSource?.getRepository(Top).findOneByOrFail({ id: top.id })
    )?.coverKey;
    expect(currentKey).toBeTruthy();
    expect(deleteObject).not.toHaveBeenCalledWith(currentKey);
  });

  it('keeps PostgreSQL references safe when cover replacement races with removal or Top deletion', async () => {
    const top = await service.create({
      title: 'Removal race',
      discId,
      date: '2026-04-02',
      editionYear: 2026,
    });
    const oldKey = `tops/reels/${top.id}/old.webp`;
    await dataSource
      ?.getRepository(Top)
      .update({ id: top.id }, { coverKey: oldKey });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const file = {
      fieldname: 'file',
      originalname: 'cover.jpg',
      encoding: '7bit',
      mimetype: 'image/jpeg',
      size: jpeg.length,
      buffer: jpeg,
    } as Express.Multer.File;
    let releaseUpload: (() => void) | undefined;
    let signalUpload: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      signalUpload = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseUpload = resolve;
    });
    uploadObject.mockImplementation(async () => {
      signalUpload?.();
      await gate;
      return 'ignored';
    });

    const pendingReplacement = service.uploadCover(top.id, file);
    await started;
    await service.removeCover(top.id);
    releaseUpload?.();
    await pendingReplacement;
    const keyAfterRemovalRace = (
      await dataSource?.getRepository(Top).findOneByOrFail({ id: top.id })
    )?.coverKey;
    expect(keyAfterRemovalRace).toBeTruthy();
    expect(deleteObject).not.toHaveBeenCalledWith(keyAfterRemovalRace);
    expect(deleteObject).toHaveBeenCalledWith(oldKey);

    let releaseDeleteRace: (() => void) | undefined;
    let signalDeleteRace: (() => void) | undefined;
    const deleteUploadStarted = new Promise<void>((resolve) => {
      signalDeleteRace = resolve;
    });
    const deleteUploadGate = new Promise<void>((resolve) => {
      releaseDeleteRace = resolve;
    });
    uploadObject.mockImplementation(async () => {
      signalDeleteRace?.();
      await deleteUploadGate;
      return 'ignored';
    });
    const pendingUpload = service.uploadCover(top.id, file);
    await deleteUploadStarted;
    await service.remove(top.id);
    releaseDeleteRace?.();
    await expect(pendingUpload).rejects.toMatchObject({ status: 404 });
    expect(
      await dataSource?.getRepository(Top).findOneBy({ id: top.id }),
    ).toBeNull();
    expect(deleteObject).toHaveBeenCalledTimes(3);
  });

  it('compares public annual EXPLAIN ANALYZE plans with and without an edition-year index on 50,000 synthetic rows', async () => {
    await dataSource?.query(
      `
      INSERT INTO "tops" ("title", "discId", "date", "editionYear", "isPublished")
      SELECT 'Synthetic top ' || series, $1,
        DATE '2021-01-01' + ((series - 1) % 3650)::integer,
        2021 + ((series - 1) % 10)::integer,
        (series % 2 = 0)
      FROM generate_series(1, 50000) AS series
    `,
      [discId],
    );
    await dataSource?.query('ANALYZE "tops"');

    const publicQuery = `SELECT top.id, top.title, top.date, top."editionYear", top."articleUrl", top."instagramUrl", top."coverKey", disc.id, disc.image FROM tops top LEFT JOIN disc ON disc.id = top."discId" WHERE top."editionYear" = 2026 ORDER BY top.date ASC, top.id ASC`;
    const withoutIndex = await dataSource?.query(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${publicQuery}`,
    );
    await dataSource?.query(
      'CREATE INDEX "tops_edition_year_candidate" ON "tops" ("editionYear", "date", "id")',
    );
    await dataSource?.query('ANALYZE "tops"');
    const withIndex = await dataSource?.query(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${publicQuery}`,
    );
    console.info(
      'TOPS_B06_EXPLAIN_ANALYZE',
      JSON.stringify({
        rows: 50000,
        years: 10,
        withoutDateIdIndex: withoutIndex,
        withDateIdIndex: withIndex,
      }),
    );
    await dataSource?.query('DROP INDEX "tops_edition_year_candidate"');
  });
});
