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
import { CatalogImportExecutionService } from './execution/catalog-import-execution.service';
import { CatalogImportGeoService } from './geography/catalog-import-geo.service';
import { CatalogImportManagementService } from './management/catalog-import-management.service';
import { CatalogImportMetricsService } from './metrics/catalog-import-metrics.service';
import { ImportWorkerScaler } from './heroku/import-worker-scaler.service';
import {
  DiscardImportRowDto,
  ResolveImportRowDto,
  RetryImportRowsDto,
} from './dto/management.dto';
import { CreateCatalogImportDto } from './dto/create-import.dto';
import {
  AddCatalogImportRowsDto,
  ImportConcertRowDto,
  ImportLineupArtistDto,
  ImportProvenanceDto,
} from './dto/import-rows.dto';
import { EditCatalogImportRowDto } from './dto/edit-row.dto';
import { ListCatalogImportRowsDto } from './dto/list-rows.dto';

function toPlainLineup(
  lineup: ImportLineupArtistDto[] | undefined,
): Array<{ name: string; artistId: string | null }> | null {
  if (!lineup) return null;
  return lineup.map((entry) => ({
    name: entry.name,
    artistId: entry.artistId ?? null,
  }));
}

export function toRowPayload(
  row: ImportConcertRowDto,
): Record<string, unknown> {
  return {
    type: row.type,
    name: row.name ?? null,
    lineup: toPlainLineup(row.lineup),
    startDate: row.startDate,
    endDate: row.endDate ?? null,
    city: row.city,
    province: row.province ?? null,
    region: row.region ?? null,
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
    private readonly executionService: CatalogImportExecutionService,
    private readonly geoService: CatalogImportGeoService,
    private readonly managementService: CatalogImportManagementService,
    private readonly metricsService: CatalogImportMetricsService,
    private readonly workerScaler: ImportWorkerScaler,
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
      const provided: Record<string, unknown> = Object.fromEntries(
        Object.entries(concertFields).filter(
          ([, value]) => value !== undefined,
        ),
      );
      if (Array.isArray(provided['lineup'])) {
        provided['lineup'] = toPlainLineup(
          provided['lineup'] as ImportLineupArtistDto[],
        );
      }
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

  @Post(':id/start')
  @HttpCode(HttpStatus.ACCEPTED)
  async startExecution(@Param('id') id: string, @GetUser() user: User) {
    try {
      const started = await this.executionService.startExecution(id, user.id);
      await this.workerScaler.ensureWorkerRunning('import-start');
      return { data: started };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Get(':id/execution')
  async getExecution(@Param('id') id: string, @GetUser() user: User) {
    try {
      return { data: await this.executionService.getExecution(id, user.id) };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Post(':id/reconcile')
  @HttpCode(HttpStatus.ACCEPTED)
  async reconcile(@Param('id') id: string, @GetUser() user: User) {
    try {
      const report = await this.executionService.reconcileImport(id, user.id);
      await this.managementService.logAction(
        id,
        'reconcile',
        user.id,
        report.actions.join(','),
      );
      return { data: report };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Post(':id/geo')
  @HttpCode(HttpStatus.ACCEPTED)
  async prepareGeo(@Param('id') id: string, @GetUser() user: User) {
    try {
      const prepared = await this.geoService.prepareGeo(id, user.id);
      if (prepared.jobId !== null) {
        await this.workerScaler.ensureWorkerRunning('geo-prepare');
      }
      return { data: prepared };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Get(':id/geo')
  async getGeoStatus(@Param('id') id: string, @GetUser() user: User) {
    try {
      return { data: await this.geoService.getGeoStatus(id, user.id) };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Get(':id/metrics')
  async getMetrics(@Param('id') id: string, @GetUser() user: User) {
    try {
      return { data: await this.metricsService.getMetrics(id, user.id) };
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
          reasonCode: query.reasonCode,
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

  @Get(':id/rows/:clientRowId')
  async getRow(
    @Param('id') id: string,
    @Param('clientRowId') clientRowId: string,
    @GetUser() user: User,
  ) {
    try {
      return {
        data: await this.importsService.getRow(id, clientRowId, user.id),
      };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Post(':id/pause')
  @HttpCode(HttpStatus.ACCEPTED)
  async pause(@Param('id') id: string, @GetUser() user: User) {
    try {
      const result = await this.executionService.pauseExecution(id, user.id);
      await this.managementService.logAction(id, 'pause', user.id, null);
      return { data: result };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Post(':id/resume')
  @HttpCode(HttpStatus.ACCEPTED)
  async resume(@Param('id') id: string, @GetUser() user: User) {
    try {
      const result = await this.executionService.resumeExecution(id, user.id);
      await this.managementService.logAction(id, 'resume', user.id, null);
      await this.workerScaler.ensureWorkerRunning('import-resume');
      return { data: result };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.ACCEPTED)
  async cancel(@Param('id') id: string, @GetUser() user: User) {
    try {
      const result = await this.executionService.cancelExecution(id, user.id);
      await this.managementService.logAction(id, 'cancel', user.id, null);
      return { data: result };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Post(':id/rows/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  async retryRows(
    @Param('id') id: string,
    @Body() dto: RetryImportRowsDto,
    @GetUser() user: User,
  ) {
    try {
      const result = await this.executionService.retryImportRows(
        id,
        user.id,
        dto.clientRowIds,
      );
      if (result.jobId !== null) {
        await this.workerScaler.ensureWorkerRunning('import-retry');
      }
      await this.managementService.logAction(
        id,
        'retry',
        user.id,
        `round ${result.round}: ${result.retried.length} retried, ${result.skipped.length} skipped`,
      );
      return { data: result };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Post(':id/rows/:clientRowId/discard')
  async discardRow(
    @Param('id') id: string,
    @Param('clientRowId') clientRowId: string,
    @Body() dto: DiscardImportRowDto,
    @GetUser() user: User,
  ) {
    try {
      return {
        data: await this.managementService.discardRow(
          id,
          clientRowId,
          user.id,
          {
            expectedContentHash: dto.expectedContentHash,
            note: dto.note,
            authorizedBy: user.id,
          },
        ),
      };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Post(':id/rows/:clientRowId/resolve')
  async resolveRow(
    @Param('id') id: string,
    @Param('clientRowId') clientRowId: string,
    @Body() dto: ResolveImportRowDto,
    @GetUser() user: User,
  ) {
    try {
      return {
        data: await this.managementService.resolveRow(
          id,
          clientRowId,
          user.id,
          {
            expectedContentHash: dto.expectedContentHash,
            eventId: dto.eventId,
            authorizationNote: dto.authorizationNote,
            authorizedBy: user.id,
            note: dto.note,
          },
        ),
      };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }

  @Get(':id/actions')
  async listActions(@Param('id') id: string, @GetUser() user: User) {
    try {
      return { data: await this.managementService.listActions(id, user.id) };
    } catch (error: unknown) {
      toHttpError(error);
    }
  }
}
