import {
  Column,
  Check,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  Index,
  JoinColumn,
} from 'typeorm';
import { Version } from './version.entity';
import { User } from '../../../identity/auth/entities/user.entity';
import { Audience } from '../../audience/audience';
import { InternalArea } from '../../audience/internal-area';

export enum ChangeType {
  FEAT = 'feat',
  FIX = 'fix',
  DOCS = 'docs',
  STYLE = 'style',
  REFACTOR = 'refactor',
  PERF = 'perf',
  TEST = 'test',
  BUILD = 'build',
  CI = 'ci',
  CHORE = 'chore',
  REVERT = 'revert',
}

export enum DevState {
  TODO = 'todo',
  IN_PROGRESS = 'in_progress',
  IN_REVIEW = 'in_review',
  DONE = 'done',
}

export enum Priority {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
  SUGGESTION = 'suggestion',
}

@Entity()
@Check(
  'CHK_version_item_internal_area_audience',
  `"internalArea" IS NULL OR "audience" = 'internal'`,
)
export class VersionItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'enum', enum: ChangeType })
  type: ChangeType;

  @Column('text')
  description: string;

  @Column({
    type: 'enum',
    enum: Audience,
    enumName: 'audience_enum',
  })
  audience: Audience;

  @Column({
    type: 'enum',
    enum: InternalArea,
    enumName: 'internal_area_enum',
    nullable: true,
  })
  internalArea: InternalArea | null;

  @Column('varchar', { length: 100, nullable: true })
  scope?: string;

  @Column({ type: 'enum', enum: Priority, default: Priority.MEDIUM })
  priority: Priority;

  @Column({ type: 'varchar', length: 200, nullable: true })
  branch: string | null;

  @Index()
  @Column({ type: 'enum', enum: DevState, default: DevState.TODO })
  state: DevState;

  @ManyToOne(() => Version, (version) => version.items, {
    onDelete: 'CASCADE',
    nullable: true,
  })
  version: Version | null;

  @ManyToOne(() => User, { nullable: true, eager: false, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'backUserId' })
  backUser?: User;

  @ManyToOne(() => User, { nullable: true, eager: false, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'frontUserId' })
  frontUser?: User;
}
