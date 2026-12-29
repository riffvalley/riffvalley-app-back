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
import { AsyncJobItem } from './async-job-item.entity';

export type AsyncJobStatus =
  | 'queued'
  | 'leased'
  | 'succeeded'
  | 'partially_succeeded'
  | 'failed'
  | 'cancelled';

@Entity('async_jobs')
@Check(
  'CHK_async_jobs_status',
  `"status" IN ('queued', 'leased', 'succeeded', 'partially_succeeded', 'failed', 'cancelled')`,
)
@Check('CHK_async_jobs_attempt_count', '"attempt_count" >= 0')
@Check('CHK_async_jobs_max_attempts', '"max_attempts" >= 1')
@Index('UQ_async_jobs_idempotency_key', ['idempotencyKey'], { unique: true })
@Index('IDX_async_jobs_claim', ['status', 'availableAt', 'priority'])
export class AsyncJob {
  @PrimaryColumn('uuid', { name: 'id' })
  id: string;

  @Column('text', { name: 'kind' })
  kind: string;

  @Column('text', { name: 'status', default: 'queued' })
  status: AsyncJobStatus;

  @Column('integer', { name: 'priority', default: 0 })
  priority: number;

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

  @OneToMany(() => AsyncJobItem, (item) => item.job)
  items: AsyncJobItem[];
}
