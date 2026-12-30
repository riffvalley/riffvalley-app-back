import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  ImportEntityResolversService,
  ImportLocalityInput,
  PreparedImportLocality,
} from '../catalog/import/resolution/import-entity-resolvers.service';
import { ImportRowReceiptsService } from '../catalog/import/receipts/import-row-receipts.service';
import type {
  ImportReceiptJsonValue,
  ImportReceiptOperation,
  ImportReceiptResult,
} from '../catalog/import/receipts/entities/import-row-receipt.entity';
import {
  MaterializeBatchArtistDto,
  MaterializeBatchDto,
  MaterializeBatchLocalityDto,
  MaterializeBatchTourDto,
  MaterializeBatchVenueDto,
} from './dto/materialize-batch.dto';
import {
  MaterializeBatchResponse,
  MaterializeBatchSummary,
  MaterializeEntityIdentity,
  MaterializeEntityResult,
  MaterializeEntityStatus,
} from './dto/materialize-batch-result';

const MATERIALIZE_OPERATION: ImportReceiptOperation = 'materialize-entity';

const MATERIALIZE_STATUSES: readonly MaterializeEntityStatus[] = [
  'created',
  'existing',
  'ambiguous',
  'invalid',
  'conflict',
  'failed',
];

class MaterializeRejectedError extends Error {
  constructor(readonly result: MaterializeEntityResult) {
    super(result.code ?? result.status);
  }
}

function toStatus(value: unknown): MaterializeEntityStatus | null {
  return MATERIALIZE_STATUSES.find((status) => status === value) ?? null;
}

function isIdentity(value: unknown): value is MaterializeEntityIdentity {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'name' in value &&
    typeof value.name === 'string'
  );
}

function isIdentityList(value: unknown): value is MaterializeEntityIdentity[] {
  return Array.isArray(value) && value.every((entry) => isIdentity(entry));
}

function parseStoredResult(
  value: ImportReceiptResult,
): MaterializeEntityResult | null {
  const key = value.key;
  const status = toStatus(value.status);
  const rawEntity = value.entity;
  if (typeof key !== 'string' || status === null) return null;
  let entity: MaterializeEntityIdentity | null = null;
  if (rawEntity !== null) {
    if (!isIdentity(rawEntity)) return null;
    entity = rawEntity;
  }
  const code = value.code;
  const message = value.message;
  const candidates = value.candidates;
  if (code !== undefined && typeof code !== 'string') return null;
  if (message !== undefined && typeof message !== 'string') return null;
  if (candidates !== undefined && !isIdentityList(candidates)) return null;
  return {
    key,
    status,
    entity,
    ...(typeof code === 'string' ? { code } : {}),
    ...(typeof message === 'string' ? { message } : {}),
    ...(candidates !== undefined && isIdentityList(candidates)
      ? { candidates }
      : {}),
  };
}

function conflictCodeOf(error: ConflictException): string | null {
  const response: unknown = error.getResponse();
  if (
    typeof response === 'object' &&
    response !== null &&
    'code' in response &&
    typeof response.code === 'string'
  )
    return response.code;
  return null;
}

@Injectable()
export class MaterializeBatchService {
  private readonly logger = new Logger(MaterializeBatchService.name);

  constructor(
    private readonly resolvers: ImportEntityResolversService,
    private readonly receipts: ImportRowReceiptsService,
  ) {}

  async materializeBatch(
    editorId: string,
    dto: MaterializeBatchDto,
  ): Promise<MaterializeBatchResponse> {
    const localityItems = dto.localities ?? [];
    const venueItems = dto.venues ?? [];
    const artistItems = dto.artists ?? [];
    const tourItems = dto.tours ?? [];

    const localities = await this.materializeLocalities(
      editorId,
      dto.batchId,
      localityItems,
    );
    const localityIdsByKey = new Map<string, string>();
    for (const result of localities) {
      if (
        result.entity !== null &&
        (result.status === 'created' || result.status === 'existing')
      )
        localityIdsByKey.set(result.key, result.entity.id);
    }

    const venues = await this.materializeVenues(
      editorId,
      dto.batchId,
      venueItems,
      localityItems.map((item) => item.key),
      localityIdsByKey,
    );

    const [artists, tours] = await Promise.all([
      this.materializeArtists(editorId, dto.batchId, artistItems),
      this.materializeTours(editorId, dto.batchId, tourItems),
    ]);

    return {
      batchId: dto.batchId,
      summary: this.summarize([localities, venues, artists, tours]),
      localities,
      venues,
      artists,
      tours,
    };
  }

  private async materializeLocalities(
    editorId: string,
    batchId: string,
    items: MaterializeBatchLocalityDto[],
  ): Promise<MaterializeEntityResult[]> {
    const seen = this.uniqueByKey(items);
    let preparedByIndex: PreparedImportLocality[] = [];
    try {
      preparedByIndex = seen.unique.length
        ? await this.resolvers.prepareLocalities(
            seen.unique.map((item) => this.toLocalityInput(item)),
          )
        : [];
    } catch (error) {
      this.logger.error(
        'Materialize batch locality preflight failed',
        error instanceof Error ? error.stack : undefined,
      );
      return items.map((item) =>
        seen.uniqueKeys.has(item.key)
          ? {
              key: item.key,
              status: 'failed' as const,
              entity: null,
              code: 'MATERIALIZE_PREFLIGHT_FAILED',
              message:
                'The locality could not be checked; retry with the same key and content',
            }
          : this.duplicateKeyResult(item.key),
      );
    }
    const results = new Map<string, MaterializeEntityResult>();
    for (const [position, item] of seen.unique.entries()) {
      const prepared = preparedByIndex[position];
      if (!prepared) {
        results.set(item.key, {
          key: item.key,
          status: 'failed',
          entity: null,
          code: 'MATERIALIZE_PREFLIGHT_FAILED',
          message:
            'The locality could not be checked; retry with the same key and content',
        });
        continue;
      }
      results.set(
        item.key,
        await this.executeEntity(
          editorId,
          batchId,
          item.key,
          this.localityContent(item),
          (manager) => this.createLocality(item, prepared, manager),
        ),
      );
    }
    return items.map(
      (item) => results.get(item.key) ?? this.duplicateKeyResult(item.key),
    );
  }

  private async materializeVenues(
    editorId: string,
    batchId: string,
    items: MaterializeBatchVenueDto[],
    localityKeys: string[],
    localityIdsByKey: Map<string, string>,
  ): Promise<MaterializeEntityResult[]> {
    const seen = this.uniqueByKey(items);
    const results = new Map<string, MaterializeEntityResult>();
    for (const item of seen.unique) {
      const localityId = this.resolveVenueLocality(
        item,
        localityKeys,
        localityIdsByKey,
      );
      if (typeof localityId !== 'string') {
        results.set(item.key, localityId);
        continue;
      }
      if (!item.name.trim()) {
        results.set(item.key, {
          key: item.key,
          status: 'invalid',
          entity: null,
          code: 'VENUE_NAME_INVALID',
          message: 'Venue name must not be empty',
        });
        continue;
      }
      results.set(
        item.key,
        await this.executeEntity(
          editorId,
          batchId,
          item.key,
          this.venueContent(item, localityId),
          (manager) => this.createVenue(item, localityId, manager),
        ),
      );
    }
    return items.map(
      (item) => results.get(item.key) ?? this.duplicateKeyResult(item.key),
    );
  }

  private async materializeArtists(
    editorId: string,
    batchId: string,
    items: MaterializeBatchArtistDto[],
  ): Promise<MaterializeEntityResult[]> {
    const seen = this.uniqueByKey(items);
    const results = new Map<string, MaterializeEntityResult>();
    for (const item of seen.unique) {
      results.set(
        item.key,
        await this.executeEntity(
          editorId,
          batchId,
          item.key,
          this.artistContent(item),
          (manager) => this.createArtist(item, manager),
        ),
      );
    }
    return items.map(
      (item) => results.get(item.key) ?? this.duplicateKeyResult(item.key),
    );
  }

  private async materializeTours(
    editorId: string,
    batchId: string,
    items: MaterializeBatchTourDto[],
  ): Promise<MaterializeEntityResult[]> {
    const seen = this.uniqueByKey(items);
    const results = new Map<string, MaterializeEntityResult>();
    for (const item of seen.unique) {
      results.set(
        item.key,
        await this.executeEntity(
          editorId,
          batchId,
          item.key,
          this.tourContent(item),
          (manager) => this.createTour(item, manager),
        ),
      );
    }
    return items.map(
      (item) => results.get(item.key) ?? this.duplicateKeyResult(item.key),
    );
  }

  private resolveVenueLocality(
    item: MaterializeBatchVenueDto,
    localityKeys: string[],
    localityIdsByKey: Map<string, string>,
  ): string | MaterializeEntityResult {
    const hasId = item.localityId !== undefined;
    const hasKey = item.localityKey !== undefined;
    if (hasId === hasKey)
      return {
        key: item.key,
        status: 'invalid',
        entity: null,
        code: 'VENUE_LOCALITY_REFERENCE_INVALID',
        message: 'Provide exactly one of localityId or localityKey',
      };
    if (hasId) {
      if (item.localityId === undefined)
        return this.duplicateKeyResult(item.key);
      return item.localityId;
    }
    if (
      item.localityKey === undefined ||
      !localityKeys.includes(item.localityKey)
    )
      return {
        key: item.key,
        status: 'invalid',
        entity: null,
        code: 'VENUE_LOCALITY_KEY_NOT_FOUND',
        message: 'The localityKey does not reference a batch locality',
      };
    const localityId = localityIdsByKey.get(item.localityKey);
    if (!localityId)
      return {
        key: item.key,
        status: 'failed',
        entity: null,
        code: 'VENUE_LOCALITY_DEPENDENCY_FAILED',
        message:
          'The batch locality was not materialized; the venue was not attempted',
      };
    return localityId;
  }

  private async executeEntity(
    editorId: string,
    batchId: string,
    key: string,
    content: ImportReceiptJsonValue,
    operation: (manager: EntityManager) => Promise<MaterializeEntityResult>,
  ): Promise<MaterializeEntityResult> {
    try {
      const execution = await this.receipts.execute(
        { editorId, batchId, rowId: key, operation: MATERIALIZE_OPERATION },
        content,
        async (manager) => this.toStoredResult(await operation(manager)),
      );
      const parsed = parseStoredResult(execution.result);
      if (!parsed)
        return {
          key,
          status: 'failed',
          entity: null,
          code: 'MATERIALIZE_RECEIPT_INVALID',
          message: 'The stored result could not be replayed',
        };
      return execution.replayed ? { ...parsed, replayed: true } : parsed;
    } catch (error) {
      if (error instanceof MaterializeRejectedError) return error.result;
      if (error instanceof ConflictException)
        return this.toReceiptConflict(key, error);
      this.logger.error(
        `Materialize batch entity ${key} failed`,
        error instanceof Error ? error.stack : undefined,
      );
      return {
        key,
        status: 'failed',
        entity: null,
        code: 'MATERIALIZE_PERSISTENCE_FAILED',
        message:
          'The entity could not be persisted; retry with the same key and content',
      };
    }
  }

  private async createLocality(
    item: MaterializeBatchLocalityDto,
    prepared: PreparedImportLocality,
    manager: EntityManager,
  ): Promise<MaterializeEntityResult> {
    const resolution = await this.resolvers.materializeLocality(
      this.toLocalityInput(item),
      manager,
      prepared,
    );
    if (
      (resolution.status === 'created' || resolution.status === 'existing') &&
      resolution.entity
    )
      return {
        key: item.key,
        status: resolution.status,
        entity: { id: resolution.entity.id, name: resolution.entity.name },
      };
    throw new MaterializeRejectedError({
      key: item.key,
      status: resolution.status,
      entity: null,
      ...(resolution.code ? { code: resolution.code } : {}),
      ...(resolution.status === 'ambiguous'
        ? { message: 'Locality identity is ambiguous; resolve it manually' }
        : {}),
      ...(resolution.status === 'invalid'
        ? {
            message:
              'Locality could not be materialized with the supplied geographic context',
          }
        : {}),
      ...(resolution.status === 'conflict'
        ? {
            message:
              'Locality conflicts with an existing identity; resolve it manually',
          }
        : {}),
    });
  }

  private async createVenue(
    item: MaterializeBatchVenueDto,
    localityId: string,
    manager: EntityManager,
  ): Promise<MaterializeEntityResult> {
    const resolution = await this.resolvers.materializeVenue(
      item.name,
      localityId,
      manager,
    );
    if (
      (resolution.status === 'created' || resolution.status === 'existing') &&
      resolution.entity
    )
      return {
        key: item.key,
        status: resolution.status,
        entity: { id: resolution.entity.id, name: resolution.entity.name },
      };
    throw new MaterializeRejectedError({
      key: item.key,
      status: 'failed',
      entity: null,
      ...(resolution.code ? { code: resolution.code } : {}),
      message: 'Venue could not be materialized in this locality',
    });
  }

  private async createArtist(
    item: MaterializeBatchArtistDto,
    manager: EntityManager,
  ): Promise<MaterializeEntityResult> {
    const resolution = await this.resolvers.materializeArtist(
      item.name,
      manager,
    );
    if (
      (resolution.status === 'created' || resolution.status === 'existing') &&
      resolution.entity
    )
      return {
        key: item.key,
        status: resolution.status,
        entity: { id: resolution.entity.id, name: resolution.entity.name },
      };
    throw new MaterializeRejectedError({
      key: item.key,
      status: resolution.status,
      entity: null,
      ...(resolution.code ? { code: resolution.code } : {}),
      ...(resolution.status === 'ambiguous'
        ? {
            message:
              'Artist name matches several catalog artists; no artist was created or selected automatically',
            candidates: (resolution.candidates ?? []).map((candidate) => ({
              id: candidate.id,
              name: candidate.name,
            })),
          }
        : {}),
      ...(resolution.status === 'invalid'
        ? { message: 'Artist name is invalid' }
        : {}),
    });
  }

  private async createTour(
    item: MaterializeBatchTourDto,
    manager: EntityManager,
  ): Promise<MaterializeEntityResult> {
    const resolution = await this.resolvers.materializeTour(
      item.name,
      item.confirmedTourId ?? null,
      manager,
    );
    if (
      (resolution.status === 'created' || resolution.status === 'existing') &&
      resolution.entity
    )
      return {
        key: item.key,
        status: resolution.status,
        entity: { id: resolution.entity.id, name: resolution.entity.name },
      };
    throw new MaterializeRejectedError({
      key: item.key,
      status: resolution.status,
      entity: null,
      ...(resolution.code ? { code: resolution.code } : {}),
      ...(resolution.entity
        ? {
            candidates: [
              { id: resolution.entity.id, name: resolution.entity.name },
            ],
          }
        : {}),
      message: this.tourRejectionMessage(resolution.code),
    });
  }

  private toLocalityInput(
    item: MaterializeBatchLocalityDto,
  ): ImportLocalityInput {
    return {
      city: item.name,
      province: item.province ?? null,
      countryId: item.countryId,
      ...(item.administrativeRegionId !== undefined
        ? { administrativeRegionId: item.administrativeRegionId }
        : {}),
    };
  }

  private localityContent(
    item: MaterializeBatchLocalityDto,
  ): ImportReceiptJsonValue {
    return {
      kind: 'locality',
      name: item.name,
      countryId: item.countryId,
      ...(item.administrativeRegionId !== undefined
        ? { administrativeRegionId: item.administrativeRegionId }
        : {}),
      ...(item.province !== undefined ? { province: item.province } : {}),
    };
  }

  private venueContent(
    item: MaterializeBatchVenueDto,
    localityId: string,
  ): ImportReceiptJsonValue {
    return { kind: 'venue', name: item.name, localityId };
  }

  private artistContent(
    item: MaterializeBatchArtistDto,
  ): ImportReceiptJsonValue {
    return { kind: 'artist', name: item.name };
  }

  private tourContent(item: MaterializeBatchTourDto): ImportReceiptJsonValue {
    return {
      kind: 'tour',
      name: item.name,
      ...(item.confirmedTourId !== undefined
        ? { confirmedTourId: item.confirmedTourId }
        : {}),
    };
  }

  private toStoredResult(result: MaterializeEntityResult): ImportReceiptResult {
    return {
      key: result.key,
      status: result.status,
      entity: result.entity
        ? { id: result.entity.id, name: result.entity.name }
        : null,
      ...(result.code !== undefined ? { code: result.code } : {}),
      ...(result.message !== undefined ? { message: result.message } : {}),
      ...(result.candidates !== undefined
        ? {
            candidates: result.candidates.map((candidate) => ({
              id: candidate.id,
              name: candidate.name,
            })),
          }
        : {}),
    };
  }

  private toReceiptConflict(
    key: string,
    error: ConflictException,
  ): MaterializeEntityResult {
    const code = conflictCodeOf(error);
    if (code === 'IMPORT_OPERATION_ID_REUSED')
      return {
        key,
        status: 'conflict',
        entity: null,
        code: 'IMPORT_IDEMPOTENCY_CONFLICT',
        message:
          'This key was already used with different content; use a new key',
      };
    if (code === 'IMPORT_OPERATION_IN_PROGRESS')
      return {
        key,
        status: 'conflict',
        entity: null,
        code: 'IMPORT_OPERATION_IN_PROGRESS',
        message:
          'This key is already being processed; retry with the same key and content',
      };
    return {
      key,
      status: 'failed',
      entity: null,
      code: 'MATERIALIZE_PERSISTENCE_FAILED',
      message:
        'The entity could not be persisted; retry with the same key and content',
    };
  }

  private uniqueByKey<T extends { key: string }>(
    items: T[],
  ): {
    unique: T[];
    uniqueKeys: Set<string>;
  } {
    const counts = new Map<string, number>();
    for (const item of items)
      counts.set(item.key, (counts.get(item.key) ?? 0) + 1);
    const unique = items.filter((item) => counts.get(item.key) === 1);
    return { unique, uniqueKeys: new Set(unique.map((item) => item.key)) };
  }

  private duplicateKeyResult(key: string): MaterializeEntityResult {
    return {
      key,
      status: 'invalid',
      entity: null,
      code: 'MATERIALIZE_KEY_DUPLICATE_IN_BATCH',
      message: 'Each key must be unique within its collection',
    };
  }

  private tourRejectionMessage(code: string | undefined): string {
    if (code === 'TOUR_CONFIRMATION_REQUIRED')
      return 'An existing tour uses this name; confirm it with confirmedTourId';
    if (code === 'TOUR_CONFIRMATION_STALE')
      return 'The confirmedTourId does not match an existing tour for this name';
    if (code === 'TOUR_CONCURRENT_COLLISION')
      return 'Another request created this tour concurrently; retry with the same key and content';
    return 'Tour could not be materialized';
  }

  private summarize(
    groups: MaterializeEntityResult[][],
  ): MaterializeBatchSummary {
    const summary: MaterializeBatchSummary = {
      total: 0,
      created: 0,
      existing: 0,
      replayed: 0,
      ambiguous: 0,
      invalid: 0,
      conflict: 0,
      failed: 0,
    };
    for (const results of groups) {
      for (const result of results) {
        summary.total += 1;
        if (result.replayed === true) summary.replayed += 1;
        else summary[result.status] += 1;
      }
    }
    return summary;
  }
}
