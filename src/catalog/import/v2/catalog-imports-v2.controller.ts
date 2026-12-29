import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Auth } from 'src/identity/auth/decorators/auth.decorator';
import { GetUser } from 'src/identity/auth/decorators/get-user.decorator';
import { ValidRoles } from 'src/identity/auth/interfaces/valid-roles';
import { User } from 'src/identity/auth/entities/user.entity';
import {
  CatalogImportNotFoundError,
  CatalogImportRowConflictError,
  CatalogImportsService,
  CatalogImportTransitionError,
} from '../persistence/catalog-imports.service';
import { ImportValidationService } from './import-validation.service';
import { CreateCatalogImportDto } from './dto/create-import.dto';
import {
  AddCatalogImportRowsDto,
  ImportConcertRowDto,
  ImportProvenanceDto,
} from './dto/import-rows.dto';
import { EditCatalogImportRowDto } from './dto/edit-row.dto';
import { ListCatalogImportRowsDto } from './dto/list-rows.dto';

function toRowPayload(row: ImportConcertRowDto): Record<string, unknown> {
  return {
    type: row.type,
    name: row.name ?? null,
    lineup: row.lineup ?? null,
    startDate: row.startDate,
    endDate: row.endDate ?? null,
    city: row.city,
    province: row.province ?? null,
    localityId: row.localityId ?? null,
    administrativeRegionId: row.administrativeRegionId ?? null,
    venueId: row.venueId ?? null,
    venue: row.venue ?? null,
    tourId: row.tourId ?? null,
    price: row.price ?? null,
    otherInfo: row.otherInfo ?? null,
  };
}

function toRowProvenance(row: {
  provenance?: ImportProvenanceDto | null;
}): Record<string, unknown> | null {
  if (!row.provenance) return null;
  return {
    source: row.provenance.source ?? null,
    url: row.provenance.url ?? null,
    externalId: row.provenance.externalId ?? null,
  };
}

function toHttpError(error: unknown): never {
  if (error instanceof CatalogImportNotFoundError) {
    throw new NotFoundException(error.message);
  }
  if (
    error instanceof CatalogImportTransitionError ||
    error instanceof CatalogImportRowConflictError
  ) {
    throw new ConflictException(error.message);
  }
  throw error;
}

@Controller('catalog/imports')
@Auth(ValidRoles.riffvalley)
export class CatalogImportsV2Controller {
  constructor(
    private readonly importsService: CatalogImportsService,
    private readonly validationService: ImportValidationService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async createImport(
    @Body() dto: CreateCatalogImportDto,
    @GetUser() user: User,
  ) {
    try {
      const created = await this.importsService.createImport({
        ownerId: user.id,
        source: dto.source,
        title: dto.title ?? undefined,
        config: dto.config,
        metadata: dto.metadata,
      });
      return { data: created };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Post(':id/rows')
  @HttpCode(HttpStatus.CREATED)
  async addRows(
    @Param('id') id: string,
    @Body() dto: AddCatalogImportRowsDto,
    @GetUser() user: User,
  ) {
    try {
      const rows = await this.importsService.addRows(
        id,
        user.id,
        dto.rows.map((row) => ({
          clientRowId: row.clientRowId,
          raw: toRowPayload(row),
          normalized: null,
          provenance: toRowProvenance(row),
        })),
      );
      const added = rows.filter((row) => !row.replayed).length;
      return { data: { added, replayed: rows.length - added, rows } };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Put(':id/rows/:clientRowId')
  async editRow(
    @Param('id') id: string,
    @Param('clientRowId') clientRowId: string,
    @Body() dto: EditCatalogImportRowDto,
    @GetUser() user: User,
  ) {
    try {
      const { provenance, ...concertFields } = dto;
      const provided = Object.fromEntries(
        Object.entries(concertFields).filter(
          ([, value]) => value !== undefined,
        ),
      );
      const current = await this.importsService.getRow(
        id,
        clientRowId,
        user.id,
      );
      if (Object.keys(provided).length === 0 && provenance === undefined) {
        return { data: current };
      }
      const updated = await this.importsService.editRow(
        id,
        clientRowId,
        user.id,
        {
          raw:
            Object.keys(provided).length === 0
              ? undefined
              : { ...current.raw, ...provided },
          provenance:
            provenance === undefined
              ? undefined
              : toRowProvenance({ provenance }),
        },
      );
      return { data: updated };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Post(':id/validate')
  @HttpCode(HttpStatus.OK)
  async validateImport(@Param('id') id: string, @GetUser() user: User) {
    try {
      const summary = await this.validationService.validateImport(id, user.id);
      return { data: summary };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Get(':id')
  async getImport(@Param('id') id: string, @GetUser() user: User) {
    try {
      return { data: await this.importsService.getImport(id, user.id) };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Get(':id/rows')
  async listRows(
    @Param('id') id: string,
    @Query() query: ListCatalogImportRowsDto,
    @GetUser() user: User,
  ) {
    try {
      const [rows, current] = await Promise.all([
        this.importsService.listRows(id, user.id, {
          status: query.status,
          limit: query.limit,
          offset: query.offset,
        }),
        this.importsService.getImport(id, user.id),
      ]);
      return {
        data: rows,
        pagination: {
          total: current.progress.total,
          limit: query.limit ?? 50,
          offset: query.offset ?? 0,
        },
      };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }
}
