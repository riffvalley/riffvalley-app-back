import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { CatalogImportRow } from './catalog-import-row.entity';

export type CatalogImportStatus =
  | 'draft'
  | 'validating'
  | 'ready'
  | 'queued'
  | 'running'
  | 'paused'
  | 'cancelling'
  | 'cancelled'
  | 'succeeded'
  | 'partially_succeeded'
  | 'failed';

export const CATALOG_IMPORT_STATUS_VALUES: CatalogImportStatus[] = [
  'draft',
  'validating',
  'ready',
  'queued',
  'running',
  'paused',
  'cancelling',
  'cancelled',
  'succeeded',
  'partially_succeeded',
  'failed',
];

export const CATALOG_IMPORT_TERMINAL_STATUSES: CatalogImportStatus[] = [
  'cancelled',
  'succeeded',
  'partially_succeeded',
  'failed',
];

@Entity('catalog_imports')
@Check(
  'CHK_catalog_imports_status',
  `"status" IN ('draft', 'validating', 'ready', 'queued', 'running', 'paused', 'cancelling', 'cancelled', 'succeeded', 'partially_succeeded', 'failed')`,
)
@Check(
  'CHK_catalog_imports_counters_nonnegative',
  `"total_rows" >= 0 AND "pending_rows" >= 0 AND "processing_rows" >= 0 AND "created_rows" >= 0 AND "unchanged_rows" >= 0 AND "updated_rows" >= 0 AND "conflict_rows" >= 0 AND "invalid_rows" >= 0 AND "failed_rows" >= 0 AND "discarded_rows" >= 0 AND "processed_rows" >= 0 AND "version" >= 0 AND "retry_count" >= 0`,
)
@Check(
  'CHK_catalog_imports_counters_consistent',
  `"processed_rows" = "created_rows" + "unchanged_rows" + "updated_rows" + "conflict_rows" + "invalid_rows" + "failed_rows" + "discarded_rows" AND "pending_rows" + "processing_rows" + "processed_rows" = "total_rows"`,
)
@Index('IDX_catalog_imports_owner_created', ['ownerId', 'createdAt'])
@Index('IDX_catalog_imports_status', ['status'])
@Index('UQ_catalog_imports_async_job', ['asyncJobId'], { unique: true })
export class CatalogImport {
  @PrimaryColumn('uuid', { name: 'id' })
  id: string;

  @Column('uuid', { name: 'owner_id' })
  ownerId: string;

  @Column('text', { name: 'source' })
  source: string;

  @Column('text', { name: 'title', nullable: true })
  title: string | null;

  @Column('text', { name: 'status', default: 'draft' })
  status: CatalogImportStatus;

  @Column('jsonb', { name: 'config', default: () => "'{}'" })
  config: Record<string, unknown>;

  @Column('jsonb', { name: 'metadata', default: () => "'{}'" })
  metadata: Record<string, unknown>;

  @Column('uuid', { name: 'async_job_id', nullable: true })
  asyncJobId: string | null;

  @Column('integer', { name: 'total_rows', default: 0 })
  totalRows: number;

  @Column('integer', { name: 'pending_rows', default: 0 })
  pendingRows: number;

  @Column('integer', { name: 'processing_rows', default: 0 })
  processingRows: number;

  @Column('integer', { name: 'created_rows', default: 0 })
  createdRows: number;

  @Column('integer', { name: 'unchanged_rows', default: 0 })
  unchangedRows: number;

  @Column('integer', { name: 'updated_rows', default: 0 })
  updatedRows: number;

  @Column('integer', { name: 'conflict_rows', default: 0 })
  conflictRows: number;

  @Column('integer', { name: 'invalid_rows', default: 0 })
  invalidRows: number;

  @Column('integer', { name: 'failed_rows', default: 0 })
  failedRows: number;

  @Column('integer', { name: 'discarded_rows', default: 0 })
  discardedRows: number;

  @Column('integer', { name: 'retry_count', default: 0 })
  retryCount: number;

  @Column('integer', { name: 'processed_rows', default: 0 })
  processedRows: number;

  @Column('integer', { name: 'version', default: 0 })
  version: number;

  @Column('text', { name: 'last_error', nullable: true })
  lastError: string | null;

  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  createdAt: Date;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  updatedAt: Date;

  @Column('timestamptz', { name: 'validated_at', nullable: true })
  validatedAt: Date | null;

  @Column('timestamptz', { name: 'started_at', nullable: true })
  startedAt: Date | null;

  @Column('timestamptz', { name: 'finished_at', nullable: true })
  finishedAt: Date | null;

  @OneToMany(() => CatalogImportRow, (row) => row.import)
  rows: CatalogImportRow[];
}
