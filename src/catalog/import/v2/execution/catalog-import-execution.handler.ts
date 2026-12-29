import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  AsyncJobHandler,
  AsyncJobItemContext,
  AsyncJobTerminalError,
} from 'src/async-jobs/handlers/async-job-handler';
import { AsyncJobHandlerRegistry } from 'src/async-jobs/registry/async-job-handler-registry.service';
import {
  CatalogImportsService,
  CatalogImportNotFoundError,
  CatalogImportTransitionError,
} from '../../persistence/catalog-imports.service';
import type { CatalogImportRowSnapshot } from '../../persistence/catalog-imports.service';
import { ImportRowReceiptsService } from '../../receipts/import-row-receipts.service';
import type {
  ImportReceiptJsonValue,
  ImportReceiptResult,
} from '../../receipts/entities/import-row-receipt.entity';
import { Event, EventType } from '../../../events/entities/event.entity';
import { EventArtist } from '../../../events/entities/event-artist.entity';
import { validateConcertRowShape } from '../helpers/validate-event-row';
import { CatalogImportExecutionService } from './catalog-import-execution.service';
import { CATALOG_IMPORT_JOB_KIND } from './catalog-import-execution.service';

type ExecutionItemPayload = {
  importId: string;
  clientRowId: string;
  ownerId: string;
  maxAttempts: number;
};

type LineupEntry = { name: string; artistId: string | null };

type RowOutcome = 'invalid' | 'conflict' | 'failed';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readItemPayload(payload: unknown): ExecutionItemPayload | null {
  if (!isRecord(payload)) return null;
  const { importId, clientRowId, ownerId, maxAttempts } = payload;
  if (
    typeof importId !== 'string' ||
    typeof clientRowId !== 'string' ||
    typeof ownerId !== 'string'
  ) {
    return null;
  }
  return {
    importId,
    clientRowId,
    ownerId,
    maxAttempts: typeof maxAttempts === 'number' ? maxAttempts : 5,
  };
}

function readLineup(raw: Record<string, unknown>): LineupEntry[] | null {
  if (!Array.isArray(raw['lineup'])) return null;
  const entries: LineupEntry[] = [];
  for (const entry of raw['lineup']) {
    if (!isRecord(entry)) return null;
    const name: unknown = entry['name'];
    if (typeof name !== 'string') return null;
    const artistIdValue = entry['artistId'] as string | null | undefined;
    if (
      typeof artistIdValue !== 'string' &&
      artistIdValue !== null &&
      artistIdValue !== undefined
    ) {
      return null;
    }
    entries.push({ name, artistId: artistIdValue ?? null });
  }
  return entries;
}

function toReceiptJson(value: unknown): ImportReceiptJsonValue {
  if (value === null) return null;
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => toReceiptJson(entry));
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, toReceiptJson(entry)]),
    );
  }
  return String(value);
}

function truncateMessage(message: string): string {
  return message.length > 2000 ? message.slice(0, 2000) : message;
}

function isIntegrityError(error: unknown): boolean {
  if (typeof error !== 'object' || error !== null) return false;
  if (!('code' in error)) return false;
  const code = (error as { code?: unknown }).code;
  return (
    typeof code === 'string' && (code.startsWith('23') || code.startsWith('22'))
  );
}

function receiptConflictCode(error: unknown): string | null {
  if (!(error instanceof ConflictException)) return null;
  const response: unknown = error.getResponse();
  if (typeof response === 'object' && response !== null && 'code' in response) {
    const code = (response as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

class RowOutcomeError extends Error {
  readonly outcome: RowOutcome;
  readonly reasonCode: string;
  readonly details: Record<string, unknown> | null;
  readonly eventId: string | null;

  constructor(
    outcome: RowOutcome,
    reasonCode: string,
    message: string,
    options: { details?: Record<string, unknown>; eventId?: string } = {},
  ) {
    super(message);
    this.name = 'RowOutcomeError';
    this.outcome = outcome;
    this.reasonCode = reasonCode;
    this.details = options.details ?? null;
    this.eventId = options.eventId ?? null;
  }
}

type ProvenanceInput = {
  source: string;
  url: string | null;
  externalId: string | null;
};

function cleanProvenanceText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  return cleaned === '' ? null : cleaned;
}

function readProvenance(raw: Record<string, unknown>): ProvenanceInput | null {
  const provenance = raw['provenance'];
  if (provenance === null || provenance === undefined) return null;
  if (!isRecord(provenance)) {
    throw new RowOutcomeError(
      'invalid',
      'PROVENANCE_INVALID',
      'Row provenance has an unsupported shape',
    );
  }
  const source = cleanProvenanceText(provenance['source'])?.toLowerCase();
  if (!source) return null;
  const externalId = cleanProvenanceText(provenance['externalId']);
  const url = cleanProvenanceText(provenance['url']);
  if (
    source.length > 60 ||
    (externalId !== null && externalId.length > 200) ||
    (url !== null && url.length > 2000)
  ) {
    throw new RowOutcomeError(
      'invalid',
      'PROVENANCE_INVALID',
      'Row provenance exceeds the supported lengths',
    );
  }
  return { source, url, externalId };
}

@Injectable()
export class CatalogImportExecutionHandler
  implements AsyncJobHandler, OnModuleInit
{
  readonly kind = CATALOG_IMPORT_JOB_KIND;
  private readonly logger = new Logger(CatalogImportExecutionHandler.name);

  constructor(
    private readonly registry: AsyncJobHandlerRegistry,
    private readonly importsService: CatalogImportsService,
    private readonly receiptsService: ImportRowReceiptsService,
    private readonly executionService: CatalogImportExecutionService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handleItem(context: AsyncJobItemContext): Promise<void> {
    const payload = readItemPayload(context.itemPayload);
    if (!payload) {
      throw new AsyncJobTerminalError('Import job item has no valid payload');
    }
    const { importId, clientRowId, ownerId, maxAttempts } = payload;

    await this.executionService.ensureRunning(importId, ownerId);

    let row: CatalogImportRowSnapshot;
    try {
      row = await this.importsService.getRow(importId, clientRowId, ownerId);
    } catch (error: unknown) {
      if (error instanceof CatalogImportNotFoundError) {
        throw new AsyncJobTerminalError('Import row no longer exists');
      }
      throw error;
    }
    if (
      row.status === 'created' ||
      row.status === 'unchanged' ||
      row.status === 'updated'
    ) {
      if (!row.eventId) {
        throw new AsyncJobTerminalError(
          'Row is resolved but has no resulting event',
        );
      }
      return;
    }
    if (row.status === 'discarded') {
      return;
    }
    if (row.status !== 'pending' && row.status !== 'processing') {
      throw new AsyncJobTerminalError(
        `Row is not executable in status ${row.status}`,
      );
    }

    try {
      if (row.status === 'pending') {
        await this.importsService.transitionRow(
          importId,
          clientRowId,
          ownerId,
          'processing',
        );
      }
      await this.processPendingRow(importId, clientRowId, ownerId, row);
    } catch (error: unknown) {
      if (error instanceof RowOutcomeError) {
        await this.markRow(importId, clientRowId, ownerId, error.outcome, {
          reasonCode: error.reasonCode,
          message: error.message,
          details: error.details,
          eventId: error.eventId,
        });
        throw new AsyncJobTerminalError(error.message);
      }
      if (error instanceof AsyncJobTerminalError || isIntegrityError(error)) {
        await this.failRowIfOpen(
          importId,
          clientRowId,
          ownerId,
          error instanceof AsyncJobTerminalError
            ? error.message
            : 'Database integrity error during execution',
        );
        throw error instanceof AsyncJobTerminalError
          ? error
          : new AsyncJobTerminalError(
              'Database integrity error during execution',
            );
      }
      if (context.attemptCount >= maxAttempts) {
        await this.failRowIfOpen(
          importId,
          clientRowId,
          ownerId,
          error instanceof Error ? error.message : 'Execution failed',
        );
        throw new AsyncJobTerminalError('Import row attempts exhausted');
      }
      throw error;
    } finally {
      try {
        await this.executionService.finalizeIfQuiet(importId, ownerId);
      } catch (error: unknown) {
        this.logger.warn(
          `finalize failed for import ${importId}: ${
            error instanceof Error ? error.message : 'unknown'
          }`,
        );
      }
    }
  }

  private async processPendingRow(
    importId: string,
    clientRowId: string,
    ownerId: string,
    row: CatalogImportRowSnapshot,
  ): Promise<void> {
    const raw = row.raw;
    if (
      raw['type'] !== 'concert' &&
      raw['type'] !== 'festival' &&
      raw['type'] !== 'tour'
    ) {
      throw new RowOutcomeError(
        'invalid',
        'INVALID_EVENT_TYPE',
        'Row type must be concert, festival or tour',
      );
    }
    const rowType = raw['type'] as 'concert' | 'festival' | 'tour';
    const lineup = readLineup(raw);
    const structural = validateConcertRowShape({
      type: rowType,
      name: typeof raw['name'] === 'string' ? raw['name'] : null,
      lineup: lineup ?? undefined,
      startDate: typeof raw['startDate'] === 'string' ? raw['startDate'] : '',
      endDate: typeof raw['endDate'] === 'string' ? raw['endDate'] : null,
    });
    if (structural) {
      throw new RowOutcomeError(
        'invalid',
        structural.reasonCode,
        structural.message,
      );
    }

    if (raw['type'] === 'concert' && (!lineup || lineup.length === 0)) {
      throw new RowOutcomeError(
        'invalid',
        'MISSING_LINEUP',
        'Concert rows require at least one lineup artist',
      );
    }

    const venueId = typeof raw['venueId'] === 'string' ? raw['venueId'] : null;
    if (!venueId) {
      throw new RowOutcomeError(
        'conflict',
        'NEEDS_VENUE_RESOLUTION',
        'Row needs a resolved venue before execution',
      );
    }
    const tourId = readOptionalUuid(raw['tourId']);
    if (tourId === 'invalid') {
      throw new RowOutcomeError(
        'invalid',
        'INVALID_TOUR_REFERENCE',
        'Tour reference has an unsupported shape',
      );
    }
    if (raw['type'] === 'tour' && tourId === null) {
      throw new RowOutcomeError(
        'conflict',
        'NEEDS_TOUR_RESOLUTION',
        'Tour rows need an explicit tour before execution',
      );
    }
    if (tourId !== null && raw['type'] !== 'concert') {
      throw new RowOutcomeError(
        'invalid',
        'TOUR_TYPE_MISMATCH',
        'Only concert rows can reference a tour',
      );
    }

    let result: ImportReceiptResult;
    try {
      const outcome = await this.receiptsService.execute(
        {
          editorId: ownerId,
          batchId: importId,
          rowId: clientRowId,
          operation: 'create-event',
        },
        toReceiptJson(raw),
        (manager) =>
          this.materializeRow(manager, {
            raw,
            venueId,
            tourId,
            lineup: lineup ?? [],
            importId,
            clientRowId,
          }),
      );
      result = outcome.result;
    } catch (error: unknown) {
      if (receiptConflictCode(error) === 'IMPORT_OPERATION_ID_REUSED') {
        throw new RowOutcomeError(
          'conflict',
          'IMPORT_CONTENT_CHANGED',
          'Row content changed after the operation was reserved',
        );
      }
      throw error;
    }

    const eventId =
      isRecord(result) && typeof result['eventId'] === 'string'
        ? result['eventId']
        : null;
    if (!eventId) {
      throw new AsyncJobTerminalError('Execution returned no event');
    }
    const recognizedUnchanged = result['unchanged'] === true;
    const current = await this.importsService.getRow(
      importId,
      clientRowId,
      ownerId,
    );
    if (current.status === 'pending' || current.status === 'processing') {
      await this.importsService.transitionRow(
        importId,
        clientRowId,
        ownerId,
        recognizedUnchanged ? 'unchanged' : 'created',
        { eventId },
      );
      return;
    }
    if (current.status === 'discarded') {
      return;
    }
    if (
      (current.status === 'created' ||
        current.status === 'unchanged' ||
        current.status === 'updated') &&
      current.eventId === eventId
    ) {
      return;
    }
    throw new AsyncJobTerminalError(
      'Row changed concurrently during execution',
    );
  }

  private async materializeRow(
    manager: EntityManager,
    input: {
      raw: Record<string, unknown>;
      venueId: string;
      tourId: string | null;
      lineup: LineupEntry[];
      importId: string;
      clientRowId: string;
    },
  ): Promise<ImportReceiptResult> {
    const venueRows = (await manager.query(
      `SELECT id, locality_id FROM venues WHERE id = $1`,
      [input.venueId],
    )) as Array<{ id: string; locality_id: string | null }>;
    const venue = venueRows[0];
    if (!venue) {
      throw new RowOutcomeError(
        'invalid',
        'VENUE_UNKNOWN',
        'Venue does not exist',
      );
    }

    await manager.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 731908))',
      [`event-import:${venue.locality_id ?? input.venueId}`],
    );

    const startDate =
      typeof input.raw['startDate'] === 'string' ? input.raw['startDate'] : '';
    const eventType =
      input.raw['type'] === 'festival' ? EventType.FESTIVAL : EventType.CONCERT;
    const name =
      typeof input.raw['name'] === 'string' && input.raw['name'].trim() !== ''
        ? input.raw['name'].trim()
        : null;
    const provenance = readProvenance(input.raw);
    const identity = provenance?.externalId
      ? {
          source: provenance.source,
          externalId: provenance.externalId,
          url: provenance.url,
        }
      : null;
    if (identity) {
      const linked = await this.findLinkedEvent(manager, identity);
      if (linked) {
        const linkedSlot = await this.loadEventSlot(manager, linked.eventId);
        if (
          linkedSlot &&
          linkedSlot.venueId === input.venueId &&
          linkedSlot.startDate === startDate &&
          linkedSlot.type === eventType &&
          (linkedSlot.name ?? null) === name
        ) {
          await this.touchProvenance(manager, identity, identity.url);
          return { eventId: linked.eventId, unchanged: true };
        }
        throw new RowOutcomeError(
          'conflict',
          'EXTERNAL_IDENTITY_CONFLICT',
          'This external identity is already linked to a different event',
          {
            details: {
              existingEventId: linked.eventId,
              source: identity.source,
            },
            eventId: linked.eventId,
          },
        );
      }
    }
    const existing = (await manager.query(
      `SELECT id FROM events
       WHERE venue_id = $1 AND start_date = $2 AND type = $3
         AND COALESCE(name, '') = COALESCE($4, '')
       LIMIT 1`,
      [input.venueId, startDate, eventType, name],
    )) as Array<{ id: string }>;
    if (existing[0]?.id) {
      const duplicate = await this.isExactDuplicate(
        manager,
        existing[0].id,
        input.lineup,
      );
      if (duplicate) {
        if (identity) {
          const attached = await this.attachProvenance(
            manager,
            existing[0].id,
            identity,
            input.importId,
            input.clientRowId,
          );
          if (attached === existing[0].id) {
            return { eventId: existing[0].id, unchanged: true };
          }
          throw new RowOutcomeError(
            'conflict',
            'EXTERNAL_IDENTITY_CONFLICT',
            'This external identity is already linked to a different event',
            {
              details: { existingEventId: attached, source: identity.source },
              eventId: attached,
            },
          );
        }
        throw new RowOutcomeError(
          'conflict',
          'DUPLICATE_CONCERT',
          'An identical event already exists at this venue and date',
        );
      }
      throw new RowOutcomeError(
        'conflict',
        'VENUE_DATE_CONFLICT',
        'A different event already exists at this venue and date',
      );
    }

    if (input.tourId !== null) {
      const tours = (await manager.query(`SELECT id FROM tours WHERE id = $1`, [
        input.tourId,
      ])) as Array<{ id: string }>;
      if (!tours[0]) {
        throw new RowOutcomeError(
          'invalid',
          'TOUR_UNKNOWN',
          'Tour does not exist',
        );
      }
    }

    const artistIds = input.lineup
      .map((entry) => entry.artistId)
      .filter((id): id is string => id !== null);
    if (artistIds.length > 0) {
      const artists = (await manager.query(
        `SELECT id FROM artists WHERE id = ANY($1::uuid[])`,
        [artistIds],
      )) as Array<{ id: string }>;
      const found = new Set(artists.map((artist) => artist.id));
      if (artistIds.some((id) => !found.has(id))) {
        throw new RowOutcomeError(
          'invalid',
          'ARTIST_UNKNOWN',
          'Lineup references unknown artists',
        );
      }
    }

    const eventRepository = manager.getRepository(Event);
    const event = await eventRepository.save(
      eventRepository.create({
        type: eventType,
        name,
        startDate,
        endDate:
          typeof input.raw['endDate'] === 'string'
            ? input.raw['endDate']
            : null,
        venueId: input.venueId,
        tourId: input.tourId,
        price:
          typeof input.raw['price'] === 'string' ? input.raw['price'] : null,
        otherInfo:
          typeof input.raw['otherInfo'] === 'string'
            ? input.raw['otherInfo']
            : null,
      }),
    );
    if (input.lineup.length > 0) {
      const lineupRepository = manager.getRepository(EventArtist);
      await lineupRepository.save(
        input.lineup.map((entry, position) =>
          lineupRepository.create({
            eventId: event.id,
            artistId: entry.artistId,
            name: entry.name,
            position: position + 1,
            tourId: null,
          }),
        ),
      );
    }
    if (identity) {
      const attached = await this.attachProvenance(
        manager,
        event.id,
        identity,
        input.importId,
        input.clientRowId,
      );
      if (attached !== event.id) {
        throw new RowOutcomeError(
          'conflict',
          'EXTERNAL_IDENTITY_CONFLICT',
          'This external identity is already linked to a different event',
          { details: { existingEventId: attached, source: identity.source } },
        );
      }
    }
    return { eventId: event.id };
  }

  private lineupSignature(lineup: LineupEntry[]): string[] {
    return lineup
      .map((entry) =>
        entry.artistId !== null
          ? `id:${entry.artistId}`
          : `name:${entry.name.trim().toLowerCase()}`,
      )
      .sort();
  }

  private async isExactDuplicate(
    manager: EntityManager,
    eventId: string,
    lineup: LineupEntry[],
  ): Promise<boolean> {
    const rows = (await manager.query(
      `SELECT artist_id, name FROM event_artists
       WHERE event_id = $1
       ORDER BY position`,
      [eventId],
    )) as Array<{ artist_id: string | null; name: string }>;
    const existing = rows.map((row) =>
      row.artist_id !== null
        ? `id:${row.artist_id}`
        : `name:${row.name.trim().toLowerCase()}`,
    );
    const incoming = this.lineupSignature(lineup);
    return (
      existing.length === incoming.length &&
      existing.every((signature, index) => signature === incoming[index])
    );
  }

  private async findLinkedEvent(
    manager: EntityManager,
    identity: { source: string; externalId: string },
  ): Promise<{ eventId: string } | null> {
    const rows = (await manager.query(
      `SELECT event_id FROM event_sources
       WHERE source = $1 AND external_id = $2
       LIMIT 1`,
      [identity.source, identity.externalId],
    )) as Array<{ event_id: string }>;
    return rows[0] ? { eventId: rows[0].event_id } : null;
  }

  private async loadEventSlot(
    manager: EntityManager,
    eventId: string,
  ): Promise<{
    venueId: string;
    startDate: string;
    type: string;
    name: string | null;
  } | null> {
    const rows = (await manager.query(
      `SELECT venue_id, start_date, type, name FROM events WHERE id = $1`,
      [eventId],
    )) as Array<{
      venue_id: string;
      start_date: string;
      type: string;
      name: string | null;
    }>;
    const row = rows[0];
    if (!row) return null;
    return {
      venueId: row.venue_id,
      startDate: row.start_date,
      type: row.type,
      name: row.name,
    };
  }

  private async touchProvenance(
    manager: EntityManager,
    identity: { source: string; externalId: string },
    url: string | null,
  ): Promise<void> {
    await manager.query(
      `UPDATE event_sources
       SET url = COALESCE(url, NULLIF($3, '')),
           updated_at = clock_timestamp()
       WHERE source = $1 AND external_id = $2`,
      [identity.source, identity.externalId, url],
    );
  }

  private async attachProvenance(
    manager: EntityManager,
    eventId: string,
    identity: { source: string; externalId: string; url: string | null },
    importId: string,
    clientRowId: string,
  ): Promise<string> {
    const inserted = (await manager.query(
      `INSERT INTO event_sources (id, event_id, source, external_id, url, metadata)
       VALUES ($1, $2, $3, $4, NULLIF($5, ''), $6::jsonb)
       ON CONFLICT DO NOTHING
       RETURNING event_id`,
      [
        randomUUID(),
        eventId,
        identity.source,
        identity.externalId,
        identity.url,
        JSON.stringify({ importId, clientRowId }),
      ],
    )) as Array<{ event_id: string }>;
    if (inserted[0]?.event_id) return inserted[0].event_id;
    const linked = await this.findLinkedEvent(manager, identity);
    return linked?.eventId ?? eventId;
  }

  private async markRow(
    importId: string,
    clientRowId: string,
    ownerId: string,
    to: 'invalid' | 'conflict' | 'failed',
    options: {
      reasonCode: string;
      message: string;
      details?: Record<string, unknown> | null;
      eventId?: string | null;
    },
  ): Promise<void> {
    try {
      await this.importsService.transitionRow(
        importId,
        clientRowId,
        ownerId,
        to,
        options,
      );
    } catch (error: unknown) {
      if (!(error instanceof CatalogImportTransitionError)) throw error;
    }
  }

  private async failRowIfOpen(
    importId: string,
    clientRowId: string,
    ownerId: string,
    message: string,
  ): Promise<void> {
    let row: CatalogImportRowSnapshot;
    try {
      row = await this.importsService.getRow(importId, clientRowId, ownerId);
    } catch {
      return;
    }
    if (row.status !== 'pending' && row.status !== 'processing') return;
    await this.markRow(importId, clientRowId, ownerId, 'failed', {
      reasonCode: 'EXECUTION_FAILED',
      message: truncateMessage(message),
    });
  }
}

function readOptionalUuid(value: unknown): string | null | 'invalid' {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return null;
  return 'invalid';
}
