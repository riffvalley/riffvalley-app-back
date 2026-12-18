import { MonthlyFeaturedService } from '../monthly-featured.service';

describe('MonthlyFeaturedService', () => {
  let query: jest.Mock<Promise<unknown>, [string, unknown[]?]>;
  let service: MonthlyFeaturedService;

  beforeEach(() => {
    query = jest.fn<Promise<unknown>, [string, unknown[]?]>();
    service = new MonthlyFeaturedService({
      query: async <T>(sql: string, parameters?: unknown[]) =>
        (await query(sql, parameters)) as T,
    });
  });

  it('returns five monthly releases in rated, featured, then random database order', async () => {
    query.mockResolvedValue([
      row('rated-1', '8.7'),
      row('rated-2', '8.1'),
      row('featured-1', null),
      row('random-1', null),
      row('random-2', null),
    ]);

    const result = await service.findCurrentMonth(
      new Date('2026-12-17T10:00:00.000Z'),
    );

    expect(result).toEqual({
      month: 12,
      year: 2026,
      discs: [
        {
          id: 'rated-1',
          artistName: 'Artist',
          title: 'rated-1',
          coverUrl: 'https://img.test/cover.jpg',
          genre: 'Rock',
          genreColor: '#123456',
          score: 8.7,
        },
        {
          id: 'rated-2',
          artistName: 'Artist',
          title: 'rated-2',
          coverUrl: 'https://img.test/cover.jpg',
          genre: 'Rock',
          genreColor: '#123456',
          score: 8.1,
        },
        {
          id: 'featured-1',
          artistName: 'Artist',
          title: 'featured-1',
          coverUrl: 'https://img.test/cover.jpg',
          genre: 'Rock',
          genreColor: '#123456',
        },
        {
          id: 'random-1',
          artistName: 'Artist',
          title: 'random-1',
          coverUrl: 'https://img.test/cover.jpg',
          genre: 'Rock',
          genreColor: '#123456',
        },
        {
          id: 'random-2',
          artistName: 'Artist',
          title: 'random-2',
          coverUrl: 'https://img.test/cover.jpg',
          genre: 'Rock',
          genreColor: '#123456',
        },
      ],
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([
      '2026-12-01',
      '2027-01-01',
      '2026-12-17',
    ]);
  });

  it.each([
    [
      'five or more rated releases',
      [
        row('rated-1', '9.1'),
        row('rated-2', '8.8'),
        row('rated-3', '8.6'),
        row('rated-4', '8.4'),
        row('rated-5', '8.2'),
      ],
      5,
    ],
    [
      'fewer than five rated',
      [
        row('rated-1', '8.7'),
        row('rated-2', '8.1'),
        row('featured-1', null),
        row('random-1', null),
        row('random-2', null),
      ],
      5,
    ],
    ['no ratings', [row('featured-1', null), row('random-1', null)], 2],
    ['no featured discs', [row('rated-1', '8.7'), row('random-1', null)], 2],
    [
      'mixed sources without duplicates',
      [row('rated-1', '8.7'), row('featured-1', null), row('random-1', null)],
      3,
    ],
    ['fewer than five eligible releases', [row('only-disc', null)], 1],
    ['no releases this month', [], 0],
  ])('returns available rows for %s', async (_label, rows, expectedCount) => {
    query.mockResolvedValue(rows);

    const response = await service.findCurrentMonth(
      new Date('2026-12-17T10:00:00.000Z'),
    );

    expect(response.discs).toHaveLength(expectedCount);
    expect(new Set(response.discs.map(({ id }) => id)).size).toBe(
      response.discs.length,
    );
  });

  it('uses the TopDiscs current-rate ranking and only selects publicly released current-month discs', async () => {
    query.mockResolvedValue([]);
    await service.findCurrentMonth(new Date('2027-01-01T00:30:00.000Z'));

    const sql = query.mock.calls[0][0];
    expect(sql).toContain('DISTINCT ON (r."discId", r."userId")');
    expect(sql).toContain('r."editedAt" DESC NULLS LAST');
    expect(sql).toContain('WHERE rate BETWEEN 0 AND 10');
    expect(sql).toContain('drs."voteCount" + 4');
    expect(sql).toContain('drs."averageRate" * drs."voteCount"');
    expect(sql).toContain('md.featured = true');
    expect(sql).toContain('RANDOM()');
    expect(sql).toContain('d."releaseDate" >= $1::date');
    expect(sql).toContain('d."releaseDate" < $2::date');
    expect(sql).toContain('d."releaseDate" <= $3::date');
    expect(sql).toContain('d.image IS NOT NULL');
    expect(sql).toContain("BTRIM(d.image) <> ''");
    expect(sql).toContain('BTRIM(d.image) AS "coverUrl"');
    expect(sql).toContain('g.color AS "genreColor"');
    expect(sql.indexOf("BTRIM(d.image) <> ''")).toBeLessThan(
      sql.indexOf('), ranked_discs AS'),
    );
    expect(sql).toContain('LIMIT 5');
    expect(query.mock.calls[0][1]).toEqual([
      '2027-01-01',
      '2027-02-01',
      '2027-01-01',
    ]);
  });

  it('changes month and year at the Madrid calendar boundary', async () => {
    query.mockResolvedValue([]);
    const beforeBoundary = await service.findCurrentMonth(
      new Date('2026-12-31T22:30:00.000Z'),
    );
    const afterBoundary = await service.findCurrentMonth(
      new Date('2026-12-31T23:30:00.000Z'),
    );

    expect([beforeBoundary.month, beforeBoundary.year]).toEqual([12, 2026]);
    expect([afterBoundary.month, afterBoundary.year]).toEqual([1, 2027]);
    expect(query.mock.calls[1][1]).toEqual([
      '2027-01-01',
      '2027-02-01',
      '2027-01-01',
    ]);
  });

  it.each([
    [
      'Spotify album links',
      'https://open.spotify.com/album/spotify-id',
      'https://open.spotify.com/album/spotify-id',
    ],
    [
      'Bandcamp album links',
      'https://riff.bandcamp.com/album/album-name',
      'https://riff.bandcamp.com/album/album-name',
    ],
    [
      'YouTube links',
      'https://youtu.be/youtube-id',
      'https://youtu.be/youtube-id',
    ],
    ['status text', 'No se encontró el álbum', undefined],
    ['unsupported domains', 'https://example.test/album', undefined],
    ['non-HTTPS links', 'http://open.spotify.com/album/id', undefined],
  ])(
    'includes only valid %s as streamingUrl',
    async (_label, link, expected) => {
      query.mockResolvedValue([row('linked', null, link ?? null)]);

      const result = await service.findCurrentMonth(
        new Date('2026-12-17T10:00:00.000Z'),
      );

      if (expected) {
        expect(result.discs[0].streamingUrl).toBe(expected);
      } else {
        expect(result.discs[0]).not.toHaveProperty('streamingUrl');
      }
      expect(query.mock.calls[0][0]).toContain('d.link AS "discLink"');
    },
  );
});

function row(id: string, score: string | null, discLink: string | null = null) {
  return {
    id,
    artistName: 'Artist',
    title: id,
    coverUrl: 'https://img.test/cover.jpg',
    genre: 'Rock',
    genreColor: '#123456',
    score,
    discLink,
  };
}
