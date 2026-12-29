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
import { AsyncJob } from './async-job.entity';

export type AsyncJobItemStatus =
  | 'queued'
  | 'leased'
  | 'succeeded'
  | 'failed'
  | 'skipped'
  | 'cancelled';

@Entity('async_job_items')
@Check(
  'CHK_async_job_items_status',
  `"status" IN ('queued', 'leased', 'succeeded', 'failed', 'skipped', 'cancelled')`,
)
@Check('CHK_async_job_items_attempt_count', '"attempt_count" >= 0')
@Check('CHK_async_job_items_max_attempts', '"max_attempts" >= 1')
@Index('UQ_async_job_items_job_index', ['job', 'inputIndex'], {
  unique: true,
})
@Index('UQ_async_job_items_idempotency_key', ['idempotencyKey'], {
  unique: true,
})
@Index('IDX_async_job_items_claim', ['job', 'status', 'availableAt'])
export class AsyncJobItem {
  @PrimaryColumn('uuid', { name: 'id' })
  id: string;

  @ManyToOne(() => AsyncJob, (job) => job.items, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  @JoinColumn({
    name: 'job_id',
    foreignKeyConstraintName: 'FK_async_job_items_job',
  })
  job: AsyncJob;

  @RelationId((item: AsyncJobItem) => item.job)
  jobId: string;

  @Column('integer', { name: 'input_index' })
  inputIndex: number;

  @Column('text', { name: 'status', default: 'queued' })
  status: AsyncJobItemStatus;

  @Column('jsonb', { name: 'payload', default: () => "'{}'" })
  payload: Record<string, unknown>;

  @Column('text', { name: 'idempotency_key', nullable: true })
  idempotencyKey: string | null;

  @Column('integer', { name: 'attempt_count', default: 0 })
  attemptCount: number;

  @Column('integer', { name: 'max_attempts', default: 5 })
  maxAttempts: number;

  @Column('timestamptz', {
    name: 'available_at',
    default: () => 'now()',
  })
  availableAt: Date;

  @Column('timestamptz', { name: 'locked_until', nullable: true })
  lockedUntil: Date | null;

  @Column('text', { name: 'locked_by', nullable: true })
  lockedBy: string | null;

  @Column('timestamptz', { name: 'heartbeat_at', nullable: true })
  heartbeatAt: Date | null;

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

  @Column('timestamptz', { name: 'finished_at', nullable: true })
  finishedAt: Date | null;
}
