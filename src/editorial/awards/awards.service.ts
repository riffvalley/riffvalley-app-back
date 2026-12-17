import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { Disc } from '../../catalog/discs/entities/disc.entity';
import { AwardGenre } from './entities/award-genre.entity';
import { AwardGenreEdition } from './entities/award-genre-edition.entity';
import { AwardGenreEditionDisc } from './entities/award-genre-edition-disc.entity';
import { CreateAwardGenreDto } from './dto/create-award-genre.dto';
import { UpdateAwardGenreDto } from './dto/update-award-genre.dto';
import { CreateAwardEditionDto } from './dto/create-award-edition.dto';
import { UpdateAwardEditionDto } from './dto/update-award-edition.dto';
import { ReplaceAwardEditionDiscsDto } from './dto/replace-award-edition-discs.dto';
import {
  AwardEditionAdminView,
  AwardEditionDiscView,
  AwardEditionSummaryView,
  AwardGenreAdminView,
  AwardGenrePublicDetailView,
  AwardGenrePublicSummaryView,
} from './dto/awards-contracts.dto';

interface AwardGenreRow {
  genre_id: string;
  genre_title: string;
  genre_description: string;
  edition_id: string | null;
  edition_year: number | string | null;
  edition_isPublished: boolean | null;
  disc_count: string;
}

interface AwardDiscRow {
  editionDisc_discId: string;
  editionDisc_position: number;
  disc_name: string;
  disc_image: string | null;
  disc_link: string | null;
  artist_id: string | null;
  artist_name: string | null;
  country_id: string | null;
  country_name: string | null;
  country_isoCode: string | null;
}

interface PublicAwardGenreRow {
  genre_id: string;
  genre_title: string;
  genre_description: string;
  published_years: number[];
}

interface PublicAwardEditionRow {
  genre_id: string;
  genre_title: string;
  genre_description: string;
  edition_year: number;
  editionDisc_discId: string | null;
  editionDisc_position: number | null;
  disc_name: string | null;
  disc_image: string | null;
  disc_link: string | null;
  artist_id: string | null;
  artist_name: string | null;
  country_id: string | null;
  country_name: string | null;
  country_isoCode: string | null;
}

const EDITION_YEAR_CONSTRAINT = 'UQ_award_genre_editions_genre_year';

@Injectable()
export class AwardsService {
  constructor(
    @InjectRepository(AwardGenre)
    private readonly genres: Repository<AwardGenre>,
    @InjectRepository(AwardGenreEdition)
    private readonly editions: Repository<AwardGenreEdition>,
    @InjectRepository(AwardGenreEditionDisc)
    private readonly editionDiscs: Repository<AwardGenreEditionDisc>,
  ) {}

  async findAllGenres(): Promise<AwardGenreAdminView[]> {
    const rows = await this.genreSummaryQuery().getRawMany<AwardGenreRow>();
    return this.mapGenreRows(rows);
  }

  async findPublicGenres(): Promise<AwardGenrePublicSummaryView[]> {
    const rows = await this.genres
      .createQueryBuilder('awardGenre')
      .innerJoin('awardGenre.editions', 'edition')
      .select('awardGenre.id', 'genre_id')
      .addSelect('awardGenre.title', 'genre_title')
      .addSelect('awardGenre.description', 'genre_description')
      .addSelect(
        'ARRAY_AGG(DISTINCT edition.year ORDER BY edition.year DESC)',
        'published_years',
      )
      .where('edition.isPublished = :isPublished', { isPublished: true })
      .groupBy('awardGenre.id')
      .addGroupBy('awardGenre.title')
      .addGroupBy('awardGenre.description')
      .orderBy('awardGenre.title', 'ASC')
      .addOrderBy('awardGenre.id', 'ASC')
      .getRawMany<PublicAwardGenreRow>();

    return rows.map((row) => ({
      id: row.genre_id,
      title: row.genre_title,
      description: row.genre_description,
      years: row.published_years.map(Number),
    }));
  }

  async findPublicGenreEdition(
    awardGenreId: string,
    year: number,
  ): Promise<AwardGenrePublicDetailView> {
    const rows = await this.editions
      .createQueryBuilder('edition')
      .innerJoin('edition.awardGenre', 'awardGenre')
      .leftJoin('edition.editionDiscs', 'editionDisc')
      .leftJoin('editionDisc.disc', 'disc')
      .leftJoin('disc.artist', 'artist')
      .leftJoin('artist.country', 'country')
      .select('awardGenre.id', 'genre_id')
      .addSelect('awardGenre.title', 'genre_title')
      .addSelect('awardGenre.description', 'genre_description')
      .addSelect('edition.year', 'edition_year')
      .addSelect('editionDisc.discId', 'editionDisc_discId')
      .addSelect('editionDisc.position', 'editionDisc_position')
      .addSelect('disc.name', 'disc_name')
      .addSelect('disc.image', 'disc_image')
      .addSelect('disc.link', 'disc_link')
      .addSelect('artist.id', 'artist_id')
      .addSelect('artist.name', 'artist_name')
      .addSelect('country.id', 'country_id')
      .addSelect('country.name', 'country_name')
      .addSelect('country.isoCode', 'country_isoCode')
      .where('edition.awardGenreId = :awardGenreId', { awardGenreId })
      .andWhere('edition.year = :year', { year })
      .andWhere('edition.isPublished = :isPublished', { isPublished: true })
      .orderBy('editionDisc.position', 'ASC')
      .addOrderBy('editionDisc.discId', 'ASC')
      .getRawMany<PublicAwardEditionRow>();

    if (rows.length === 0) {
      throw new NotFoundException('Published award edition not found');
    }
    if (
      rows.length !== 10 ||
      rows.some(
        (row) =>
          row.editionDisc_discId === null ||
          row.editionDisc_position === null ||
          row.disc_name === null,
      )
    ) {
      throw new InternalServerErrorException(
        'Published award edition has an invalid disc selection',
      );
    }

    const first = rows[0];
    return {
      id: first.genre_id,
      title: first.genre_title,
      description: first.genre_description,
      year: Number(first.edition_year),
      discs: rows.map((row) => this.mapPublicDiscRow(row)),
    };
  }

  async findGenre(id: string): Promise<AwardGenreAdminView> {
    const rows = await this.genreSummaryQuery()
      .andWhere('awardGenre.id = :id', { id })
      .getRawMany<AwardGenreRow>();
    const genre = this.mapGenreRows(rows)[0];
    if (!genre) throw new NotFoundException('Award genre not found');
    return genre;
  }

  async createGenre(dto: CreateAwardGenreDto): Promise<AwardGenreAdminView> {
    const genre = await this.genres.save(
      this.genres.create({
        title: dto.title,
        description: dto.description,
      }),
    );
    return this.findGenre(genre.id);
  }

  async updateGenre(
    id: string,
    dto: UpdateAwardGenreDto,
  ): Promise<AwardGenreAdminView> {
    const genre = await this.genres.findOneBy({ id });
    if (!genre) throw new NotFoundException('Award genre not found');
    if (dto.title !== undefined) genre.title = dto.title;
    if (dto.description !== undefined) genre.description = dto.description;
    await this.genres.save(genre);
    return this.findGenre(id);
  }

  async removeGenre(id: string): Promise<void> {
    const result = await this.genres.delete({ id });
    if ((result.affected ?? 0) === 0) {
      throw new NotFoundException('Award genre not found');
    }
  }

  async findEditions(awardGenreId: string): Promise<AwardEditionSummaryView[]> {
    await this.ensureGenreExists(awardGenreId);
    const editions = await this.editions
      .createQueryBuilder('edition')
      .leftJoin('edition.editionDiscs', 'editionDisc')
      .select('edition.id', 'id')
      .addSelect('edition.year', 'year')
      .addSelect('edition.isPublished', 'isPublished')
      .addSelect('COUNT(editionDisc.id)', 'discCount')
      .where('edition.awardGenreId = :awardGenreId', { awardGenreId })
      .groupBy('edition.id')
      .orderBy('edition.year', 'DESC')
      .addOrderBy('edition.id', 'ASC')
      .getRawMany<{
        id: string;
        year: number | string;
        isPublished: boolean;
        discCount: string;
      }>();
    return editions.map((edition) => ({
      id: edition.id,
      year: Number(edition.year),
      isPublished: edition.isPublished,
      discCount: Number(edition.discCount),
    }));
  }

  async createEdition(
    awardGenreId: string,
    dto: CreateAwardEditionDto,
  ): Promise<AwardEditionAdminView> {
    await this.ensureGenreExists(awardGenreId);
    let edition: AwardGenreEdition;
    try {
      edition = await this.editions.save(
        this.editions.create({
          awardGenreId,
          year: dto.year,
          isPublished: false,
        }),
      );
    } catch (error) {
      this.throwEditionConflict(error);
      throw error;
    }
    return this.findEdition(awardGenreId, edition.id);
  }

  async findEdition(
    awardGenreId: string,
    editionId: string,
  ): Promise<AwardEditionAdminView> {
    const edition = await this.editions.findOneBy({
      id: editionId,
      awardGenreId,
    });
    if (!edition) throw new NotFoundException('Award edition not found');
    const rows =
      await this.editionDiscQuery(editionId).getRawMany<AwardDiscRow>();
    return {
      id: edition.id,
      awardGenreId: edition.awardGenreId,
      year: edition.year,
      isPublished: edition.isPublished,
      createdAt: edition.createdAt,
      updatedAt: edition.updatedAt,
      discs: rows.map((row) => this.mapDiscRow(row)),
    };
  }

  async updateEdition(
    awardGenreId: string,
    editionId: string,
    dto: UpdateAwardEditionDto,
  ): Promise<AwardEditionAdminView> {
    try {
      await this.editions.manager.transaction(async (manager) => {
        const edition = await manager
          .getRepository(AwardGenreEdition)
          .createQueryBuilder('edition')
          .setLock('pessimistic_write')
          .where('edition.id = :editionId', { editionId })
          .getOne();
        this.assertEditionParent(edition, awardGenreId);
        if (dto.year !== undefined) edition.year = dto.year;
        if (dto.isPublished !== undefined) {
          edition.isPublished = dto.isPublished;
        }
        if (edition.isPublished) {
          const count = await manager
            .getRepository(AwardGenreEditionDisc)
            .countBy({ editionId });
          if (count !== 10) {
            throw new BadRequestException(
              'An award edition requires exactly 10 discs to be published',
            );
          }
        }
        await manager.getRepository(AwardGenreEdition).save(edition);
      });
    } catch (error) {
      this.throwEditionConflict(error);
      throw error;
    }
    return this.findEdition(awardGenreId, editionId);
  }

  async removeEdition(awardGenreId: string, editionId: string): Promise<void> {
    const result = await this.editions.delete({ id: editionId, awardGenreId });
    if ((result.affected ?? 0) === 0) {
      throw new NotFoundException('Award edition not found');
    }
  }

  async replaceEditionDiscs(
    awardGenreId: string,
    editionId: string,
    dto: ReplaceAwardEditionDiscsDto,
  ): Promise<AwardEditionAdminView> {
    await this.editions.manager.transaction(async (manager) => {
      const edition = await manager
        .getRepository(AwardGenreEdition)
        .createQueryBuilder('edition')
        .setLock('pessimistic_write')
        .where('edition.id = :editionId', { editionId })
        .getOne();
      this.assertEditionParent(edition, awardGenreId);
      if (edition.isPublished && dto.discIds.length !== 10) {
        throw new BadRequestException(
          'A published award edition must contain exactly 10 discs',
        );
      }

      if (dto.discIds.length > 0) {
        const found = await manager
          .getRepository(Disc)
          .createQueryBuilder('disc')
          .select('disc.id', 'id')
          .where('disc.id IN (:...discIds)', { discIds: dto.discIds })
          .getRawMany<{ id: string }>();
        if (found.length !== dto.discIds.length) {
          throw new BadRequestException('One or more discs do not exist');
        }
      }

      const relationRepository = manager.getRepository(AwardGenreEditionDisc);
      await relationRepository.delete({ editionId });
      if (dto.discIds.length > 0) {
        await relationRepository.insert(
          dto.discIds.map((discId, index) => ({
            editionId,
            discId,
            position: index + 1,
          })),
        );
      }
      edition.updatedAt = new Date();
      await manager.getRepository(AwardGenreEdition).save(edition);
    });
    return this.findEdition(awardGenreId, editionId);
  }

  private genreSummaryQuery() {
    return this.genres
      .createQueryBuilder('awardGenre')
      .leftJoin('awardGenre.editions', 'edition')
      .leftJoin('edition.editionDiscs', 'editionDisc')
      .select('awardGenre.id', 'genre_id')
      .addSelect('awardGenre.title', 'genre_title')
      .addSelect('awardGenre.description', 'genre_description')
      .addSelect('edition.id', 'edition_id')
      .addSelect('edition.year', 'edition_year')
      .addSelect('edition.isPublished', 'edition_isPublished')
      .addSelect('COUNT(editionDisc.id)', 'disc_count')
      .groupBy('awardGenre.id')
      .addGroupBy('edition.id')
      .orderBy('awardGenre.title', 'ASC')
      .addOrderBy('awardGenre.id', 'ASC')
      .addOrderBy('edition.year', 'DESC');
  }

  private mapGenreRows(rows: AwardGenreRow[]): AwardGenreAdminView[] {
    const genres = new Map<string, AwardGenreAdminView>();
    for (const row of rows) {
      let genre = genres.get(row.genre_id);
      if (!genre) {
        genre = {
          id: row.genre_id,
          title: row.genre_title,
          description: row.genre_description,
          editions: [],
        };
        genres.set(row.genre_id, genre);
      }
      if (row.edition_id !== null) {
        genre.editions.push({
          id: row.edition_id,
          year: Number(row.edition_year),
          isPublished: Boolean(row.edition_isPublished),
          discCount: Number(row.disc_count),
        });
      }
    }
    return [...genres.values()];
  }

  private editionDiscQuery(editionId: string) {
    return this.editionDiscs
      .createQueryBuilder('editionDisc')
      .innerJoin('editionDisc.disc', 'disc')
      .leftJoin('disc.artist', 'artist')
      .leftJoin('artist.country', 'country')
      .select('editionDisc.discId', 'editionDisc_discId')
      .addSelect('editionDisc.position', 'editionDisc_position')
      .addSelect('disc.name', 'disc_name')
      .addSelect('disc.image', 'disc_image')
      .addSelect('disc.link', 'disc_link')
      .addSelect('artist.id', 'artist_id')
      .addSelect('artist.name', 'artist_name')
      .addSelect('country.id', 'country_id')
      .addSelect('country.name', 'country_name')
      .addSelect('country.isoCode', 'country_isoCode')
      .where('editionDisc.editionId = :editionId', { editionId })
      .orderBy('editionDisc.position', 'ASC');
  }

  private mapDiscRow(row: AwardDiscRow): AwardEditionDiscView {
    return {
      id: row.editionDisc_discId,
      name: row.disc_name,
      image: row.disc_image,
      link: row.disc_link,
      position: row.editionDisc_position,
      artist:
        row.artist_id === null || row.artist_name === null
          ? null
          : {
              id: row.artist_id,
              name: row.artist_name,
              country:
                row.country_id === null || row.country_name === null
                  ? null
                  : {
                      id: row.country_id,
                      name: row.country_name,
                      isoCode: row.country_isoCode,
                    },
            },
    };
  }

  private mapPublicDiscRow(row: PublicAwardEditionRow): AwardEditionDiscView {
    if (
      row.editionDisc_discId === null ||
      row.editionDisc_position === null ||
      row.disc_name === null
    ) {
      throw new InternalServerErrorException(
        'Published award edition has an invalid disc selection',
      );
    }
    return this.mapDiscRow({
      editionDisc_discId: row.editionDisc_discId,
      editionDisc_position: row.editionDisc_position,
      disc_name: row.disc_name,
      disc_image: row.disc_image,
      disc_link: row.disc_link,
      artist_id: row.artist_id,
      artist_name: row.artist_name,
      country_id: row.country_id,
      country_name: row.country_name,
      country_isoCode: row.country_isoCode,
    });
  }

  private async ensureGenreExists(id: string): Promise<void> {
    const genre = await this.genres.findOne({
      where: { id },
      select: { id: true },
    });
    if (!genre) throw new NotFoundException('Award genre not found');
  }

  private assertEditionParent(
    edition: AwardGenreEdition | null,
    awardGenreId: string,
  ): asserts edition is AwardGenreEdition {
    if (!edition || edition.awardGenreId !== awardGenreId) {
      throw new NotFoundException('Award edition not found');
    }
  }

  private throwEditionConflict(error: unknown): void {
    if (error instanceof QueryFailedError) {
      const driverError: unknown = error.driverError;
      if (
        typeof driverError === 'object' &&
        driverError !== null &&
        'constraint' in driverError &&
        driverError.constraint === EDITION_YEAR_CONSTRAINT
      ) {
        throw new ConflictException(
          'An edition for this award genre and year already exists',
        );
      }
    }
  }
}
