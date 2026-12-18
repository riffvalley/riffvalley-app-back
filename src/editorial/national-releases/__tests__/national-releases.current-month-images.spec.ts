import { getRepositoryToken } from '@nestjs/typeorm';
import { Test, TestingModule } from '@nestjs/testing';
import { MailService } from 'src/communications/mail/mail.service';
import { Disc } from 'src/catalog/discs/entities/disc.entity';
import { NationalRelease } from '../entities/national-release.entity';
import { NationalReleasesService } from '../national-releases.service';

describe('NationalReleasesService current-month image selection', () => {
  let moduleRef: TestingModule;
  let service: NationalReleasesService;
  const releaseRepository = {
    query: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    releaseRepository.query.mockResolvedValue([
      {
        id: 'release-id',
        artistName: 'Artist',
        discName: 'Album',
        discType: 'album',
        genre: 'Rock',
        releaseDay: '2027-01-15',
        link: null,
        image: 'https://images.example.test/cover.jpg',
      },
    ]);

    moduleRef = await Test.createTestingModule({
      providers: [
        NationalReleasesService,
        {
          provide: getRepositoryToken(NationalRelease),
          useValue: releaseRepository,
        },
        { provide: getRepositoryToken(Disc), useValue: {} },
        { provide: MailService, useValue: {} },
      ],
    }).compile();

    service = moduleRef.get(NationalReleasesService);
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  it('selects up to five approved, image-bearing releases in the Madrid month', async () => {
    const result = await service.findCurrentMonthWithImages(
      new Date('2026-12-31T23:30:00.000Z'),
    );

    expect(result).toEqual({
      month: 1,
      year: 2027,
      releases: [
        {
          id: 'release-id',
          artistName: 'Artist',
          discName: 'Album',
          discType: 'album',
          genre: 'Rock',
          releaseDay: '2027-01-15',
          link: null,
          image: 'https://images.example.test/cover.jpg',
        },
      ],
    });
    expect(releaseRepository.query).toHaveBeenCalledWith(
      expect.stringContaining('ORDER BY RANDOM()'),
      ['2027-01-01', '2027-02-01'],
    );
    expect(releaseRepository.query.mock.calls[0][0]).toContain(
      'LIMIT 5',
    );
  });
});
