import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  RelationId,
  UpdateDateColumn,
} from 'typeorm';
import { CatalogImport } from './catalog-import.entity';

export type CatalogImportRowStatus =
  | 'pending'
  | 'processing'
  | 'created'
  | 'unchanged'
  | 'updated'
  | 'conflict'
  | 'invalid'
  | 'failed'
  | 'discarded';

export const CATALOG_IMPORT_ROW_STATUS_VALUES: CatalogImportRowStatus[] = [
  'pending',
  'processing',
  'created',
  'unchanged',
  'updated',
  'conflict',
  'invalid',
  'failed',
  'discarded',
];

export const CATALOG_IMPORT_ROW_TERMINAL_OUTCOMES: CatalogImportRowStatus[] = [
  'created',
  'unchanged',
  'updated',
  'conflict',
  'invalid',
  'failed',
  'discarded',
];

@Entity('catalog_import_rows')
@Check(
  'CHK_catalog_import_rows_status',
  `"status" IN ('pending', 'processing', 'created', 'unchanged', 'updated', 'conflict', 'invalid', 'failed', 'discarded')`,
)
@Check('CHK_catalog_import_rows_attempt_count', '"attempt_count" >= 0')
@Check(
  'CHK_catalog_import_rows_content_hash',
  `"content_hash" ~ '^[a-f0-9]{64}$'`,
)
@Check(
  'CHK_catalog_import_rows_result',
  `("status" IN ('created', 'unchanged', 'updated') AND "event_id" IS NOT NULL) OR "status" NOT IN ('created', 'unchanged', 'updated')`,
)
@Check(
  'CHK_catalog_import_rows_authorization',
  `("status" = 'updated' AND "authorized_by" IS NOT NULL AND "authorized_at" IS NOT NULL) OR "status" <> 'updated'`,
)
@Index('UQ_catalog_import_rows_identity', ['import', 'clientRowId'], {
  unique: true,
})
@Index('IDX_catalog_import_rows_import_status', ['import', 'status'])
@Index('IDX_catalog_import_rows_import_order', ['import', 'rowIndex'])
@Index('IDX_catalog_import_rows_event', ['eventId'])
export class CatalogImportRow {
  @PrimaryColumn('uuid', { name: 'id' })
  id: string;

  @ManyToOne(() => CatalogImport, (import_) => import_.rows, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  @JoinColumn({
    name: 'import_id',
    foreignKeyConstraintName: 'FK_catalog_import_rows_import',
  })
  import: CatalogImport;

  @RelationId((row: CatalogImportRow) => row.import)
  importId: string;

  @Column('uuid', { name: 'client_row_id' })
  clientRowId: string;

  @Column('integer', { name: 'row_index' })
  rowIndex: number;

  @Column('text', { name: 'status', default: 'pending' })
  status: CatalogImportRowStatus;

  @Column('jsonb', { name: 'raw' })
  raw: Record<string, unknown>;

  @Column('jsonb', { name: 'normalized', nullable: true })
  normalized: Record<string, unknown> | null;

  @Column('char', { name: 'content_hash', length: 64 })
  contentHash: string;

  @Column('jsonb', { name: 'provenance', nullable: true })
  provenance: Record<string, unknown> | null;

  @Column('text', { name: 'reason_code', nullable: true })
  reasonCode: string | null;

  @Column('text', { name: 'message', nullable: true })
  message: string | null;

  @Column('jsonb', { name: 'details', nullable: true })
  details: Record<string, unknown> | null;

  @Column('integer', { name: 'attempt_count', default: 0 })
  attemptCount: number;

  @Column('timestamptz', { name: 'last_attempt_at', nullable: true })
  lastAttemptAt: Date | null;

  @Column('uuid', { name: 'event_id', nullable: true })
  eventId: string | null;

  @Column('uuid', { name: 'async_job_item_id', nullable: true })
  asyncJobItemId: string | null;

  @Column('uuid', { name: 'authorized_by', nullable: true })
  authorizedBy: string | null;

  @Column('timestamptz', { name: 'authorized_at', nullable: true })
  authorizedAt: Date | null;

  @Column('text', { name: 'authorization_note', nullable: true })
  authorizationNote: string | null;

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
}
