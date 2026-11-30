import { Repository } from 'typeorm';
import { Rate } from '../../entities/rate.entity';
import { RateVoteEvent } from '../../entities/rate-vote-event.entity';
import { CommunityDashboardRatesService } from '../community-dashboard-rates.service';

describe('CommunityDashboardRatesService', () => {
  let rates: jest.Mocked<Pick<Repository<Rate>, 'query'>>;
  let events: jest.Mocked<Pick<Repository<RateVoteEvent>, 'query'>>;
  let service: CommunityDashboardRatesService;

  beforeEach(() => {
    rates = { query: jest.fn() };
    events = { query: jest.fn() };
    service = new CommunityDashboardRatesService(rates, events);
  });

  it('returns historical distinct-disc rankings and preserves cover row-count semantics', async () => {
    rates.query
      .mockResolvedValueOnce([{ userId: 'u1', username: 'A', count: '3' }])
      .mockResolvedValueOnce([{ userId: 'u2', username: 'B', count: '4' }]);

    await expect(service.getRankings(2026)).resolves.toEqual({
      year: 2026,
      topUsersByRates: [{ user: { id: 'u1', username: 'A' }, rateCount: 3 }],
      topUsersByCover: [{ user: { id: 'u2', username: 'B' }, totalCover: 4 }],
    });
    expect(events.query).not.toHaveBeenCalled();
    expect(rates.query.mock.calls[0][0]).toContain(
      'COUNT(DISTINCT current_scores."discId")',
    );
    expect(rates.query.mock.calls[0][0]).toContain('currentRate" >= 0');
    expect(rates.query.mock.calls[0][0]).toContain(
      'disc."releaseDate" >= $1::date',
    );
    expect(rates.query.mock.calls[0][0]).toContain(
      'rate."createdAt" >= $5::timestamptz',
    );
    expect(rates.query.mock.calls[0][0]).toContain(
      'ORDER BY count DESC, username ASC, "userId" ASC',
    );
    expect(rates.query.mock.calls[0][0]).toContain('LIMIT 20');
    expect(rates.query.mock.calls[1][0]).toContain('r.cover IS NOT NULL');
    expect(rates.query.mock.calls[1][0]).toContain('COUNT(r.id)::int');
  });

  it('uses the shared UTC set-event cohort for the 2027 musical ranking', async () => {
    events.query.mockResolvedValueOnce([
      { userId: 'u1', username: 'A', count: '2' },
    ]);
    rates.query.mockResolvedValueOnce([]);

    const result = await service.getRankings(2027);

    expect(result.topUsersByRates[0].rateCount).toBe(2);
    const sql = String(events.query.mock.calls[0][0]);
    expect(sql).toContain("event.event_type = 'set'");
    expect(sql).toContain('COUNT(DISTINCT current_scores."discId")');
    expect(sql).toContain('event.previous_value IS NULL');
    expect(sql).toContain('event.new_value IS NOT NULL');
    expect(sql).toContain('disc."releaseDate" >= $1::date');
    expect(sql).toContain('event.occurred_at >= $3::timestamptz');
    expect(sql).toContain('event.new_value IS NOT NULL');
    expect(sql).toContain('LIMIT 20');
    expect(events.query.mock.calls[0][1]).toEqual([
      '2027-01-01',
      '2028-01-01',
      new Date('2027-01-01T00:00:00.000Z'),
      new Date('2028-01-01T00:00:00.000Z'),
    ]);
  });

  it('keeps historical modal aggregates on current non-null unique rates and returns fixed bins', async () => {
    rates.query
      .mockResolvedValueOnce([
        { ratedDiscs: '2', participatingUsers: '3', averageRating: '5.25' },
      ])
      .mockResolvedValueOnce([
        { bucket: '0-1', count: '1' },
        { bucket: '>1-3', count: '0' },
        { bucket: '>3-5', count: '2' },
        { bucket: '>5-7', count: '0' },
        { bucket: '>7-10', count: '0' },
        { bucket: '10', count: '0' },
      ])
      .mockResolvedValueOnce([{ id: 'g1', name: 'Rock', ratedDiscs: '2' }]);
    events.query.mockResolvedValueOnce([]);

    await expect(service.getStats(2026)).resolves.toEqual({
      year: 2026,
      summary: { ratedDiscs: 2, participatingUsers: 3, averageRating: 5.25 },
      ratingDistribution: [
        {
          label: '0–1',
          min: 0,
          max: 1,
          minInclusive: true,
          maxInclusive: true,
          count: 1,
        },
        {
          label: '>1–3',
          min: 1,
          max: 3,
          minInclusive: false,
          maxInclusive: true,
          count: 0,
        },
        {
          label: '>3–5',
          min: 3,
          max: 5,
          minInclusive: false,
          maxInclusive: true,
          count: 2,
        },
        {
          label: '>5–7',
          min: 5,
          max: 7,
          minInclusive: false,
          maxInclusive: true,
          count: 0,
        },
        {
          label: '>7–<10',
          min: 7,
          max: 10,
          minInclusive: false,
          maxInclusive: false,
          count: 0,
        },
        {
          label: '10',
          min: 10,
          max: 10,
          minInclusive: true,
          maxInclusive: true,
          count: 0,
        },
      ],
      currentStreaks: [],
      topGenres: [{ id: 'g1', name: 'Rock', ratedDiscs: 2 }],
    });
    expect(rates.query).toHaveBeenCalledTimes(3);
    expect(String(rates.query.mock.calls[0][0])).toContain('AVG(mean_rating)');
    expect(String(rates.query.mock.calls[0][0])).toContain(
      'rate."createdAt" >= $5::timestamptz',
    );
    const genreSql = String(rates.query.mock.calls[2][0]);
    expect(genreSql).toContain('COUNT(DISTINCT votes.disc_id)');
    expect(genreSql).toContain('LIMIT 5');
    expect(genreSql).toContain(
      'ORDER BY "ratedDiscs" DESC, genre.name ASC, genre.id ASC',
    );
    expect(genreSql).toContain('current_scores."currentRate" IS NOT NULL');
    expect(genreSql).toContain('current_scores."currentRate" >= 0');
    expect(genreSql).not.toContain('r.cover');
    expect(genreSql).toContain('PARTITION BY "userId", "discId"');
    expect(genreSql).toContain('disc."releaseDate" >= $1::date');
    expect(genreSql).toContain('rate."createdAt" >= $5::timestamptz');
  });

  it('returns at most five historically ranked genres with IDs and numeric counts', async () => {
    rates.query
      .mockResolvedValueOnce([
        { ratedDiscs: '0', participatingUsers: '0', averageRating: null },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 'g1', name: 'A', ratedDiscs: '10' },
        { id: 'g2', name: 'B', ratedDiscs: '9' },
        { id: 'g3', name: 'C', ratedDiscs: '8' },
        { id: 'g4', name: 'D', ratedDiscs: '7' },
        { id: 'g5', name: 'E', ratedDiscs: '6' },
      ]);
    events.query.mockResolvedValueOnce([]);

    const result = await service.getStats(2025);

    expect(result.topGenres).toEqual([
      { id: 'g1', name: 'A', ratedDiscs: 10 },
      { id: 'g2', name: 'B', ratedDiscs: 9 },
      { id: 'g3', name: 'C', ratedDiscs: 8 },
      { id: 'g4', name: 'D', ratedDiscs: 7 },
      { id: 'g5', name: 'E', ratedDiscs: 6 },
    ]);
    expect(result).not.toHaveProperty('topGenre');
  });

  it.each([2026, 2027])(
    'returns an empty genre array when no results exist for year %s',
    async (year) => {
      const repository = year < 2027 ? rates : events;
      repository.query
        .mockResolvedValueOnce([
          { ratedDiscs: '0', participatingUsers: '0', averageRating: null },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      if (year >= 2027) events.query.mockResolvedValueOnce([]);
      else events.query.mockResolvedValueOnce([]);

      await expect(service.getStats(year)).resolves.toMatchObject({
        year,
        topGenres: [],
      });
    },
  );

  it('returns fewer than five genres without padding the result', async () => {
    rates.query
      .mockResolvedValueOnce([
        { ratedDiscs: '2', participatingUsers: '1', averageRating: '4' },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 'g1', name: 'Rock', ratedDiscs: '2' },
        { id: 'g2', name: 'Jazz', ratedDiscs: '1' },
      ]);
    events.query.mockResolvedValueOnce([]);

    const result = await service.getStats(2026);

    expect(result.topGenres).toEqual([
      { id: 'g1', name: 'Rock', ratedDiscs: 2 },
      { id: 'g2', name: 'Jazz', ratedDiscs: 1 },
    ]);
  });

  it('uses event new_value for post-2026 aggregates and computes active Madrid day streaks', async () => {
    events.query
      .mockResolvedValueOnce([
        { ratedDiscs: '1', participatingUsers: '1', averageRating: '0' },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'g2', name: 'Prog', ratedDiscs: '1' }]);
    events.query.mockResolvedValueOnce([
      { userId: 'u1', username: 'A', days: '2' },
    ]);

    const result = await service.getStats(2027);

    expect(result.summary.averageRating).toBe(0);
    expect(result.currentStreaks).toEqual([
      { user: { id: 'u1', username: 'A' }, days: 2 },
    ]);
    expect(result.topGenres).toEqual([
      { id: 'g2', name: 'Prog', ratedDiscs: 1 },
    ]);
    const summarySql = String(events.query.mock.calls[0][0]);
    expect(summarySql).toContain('event.new_value::numeric AS value');
    expect(summarySql).toContain("event.event_type = 'set'");
    expect(summarySql).toContain('event.previous_value IS NULL');
    expect(summarySql).toContain('disc."releaseDate" >= $1::date');
    const genreSql = String(events.query.mock.calls[2][0]);
    expect(genreSql).toContain("event.event_type = 'set'");
    expect(genreSql).toContain('event.new_value IS NOT NULL');
    expect(genreSql).not.toContain("event.event_type = 'change'");
    expect(genreSql).toContain('COUNT(DISTINCT votes.disc_id)');
    expect(events.query.mock.calls[0][1]).toEqual([
      '2027-01-01',
      '2028-01-01',
      new Date('2027-01-01T00:00:00.000Z'),
      new Date('2028-01-01T00:00:00.000Z'),
    ]);
    expect(genreSql).toContain('LIMIT 5');
    expect(genreSql).toContain(
      'ORDER BY "ratedDiscs" DESC, genre.name ASC, genre.id ASC',
    );
    expect(genreSql).toContain('disc."releaseDate" >= $1::date');
    const streakSql = String(events.query.mock.calls[3][0]);
    expect(streakSql).toContain("AT TIME ZONE 'Europe/Madrid'");
    expect(streakSql).toContain(
      'ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY activity_day)',
    );
    expect(streakSql).toContain('latest_day >=');
  });
});
