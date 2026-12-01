import {
  Column,
  Check,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../../identity/auth/entities/user.entity';
import { VersionItem } from '../../versions/entities/version-item.entity';
import { Audience } from '../../audience/audience';
import { InternalArea } from '../../audience/internal-area';

export enum SuggestionStatus {
  IN_PROGRESS = 'in_progress',
  DONE = 'done',
  REJECTED = 'rejected',
}

export enum SuggestionPriority {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
}

export enum SuggestionType {
  SUGGESTION = 'suggestion',
  BUG = 'bug',
}

export enum SuggestionCategory {
  ALBUMS = 'albums',
  ARTISTS = 'artists',
  VOTES = 'votes',
  STATISTICS = 'statistics',
  RANKINGS = 'rankings',
  EVENTS = 'events',
  HOME = 'home',
  ACCOUNT = 'account',
  OTHER = 'other',
}

export type SuggestionCategoryFilter = SuggestionCategory | 'uncategorized';

@Entity('suggestion')
@Check(
  'CHK_suggestion_audience_category',
  `("audience" = 'public' AND ("category" IS NULL OR "category" IN ('albums', 'artists', 'votes', 'statistics', 'rankings', 'events', 'home', 'account', 'other'))) OR ("audience" = 'internal' AND "category" IS NULL)`,
)
@Check(
  'CHK_suggestion_internal_area_audience',
  `"internalArea" IS NULL OR "audience" = 'internal'`,
)
export class Suggestion {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('varchar', { length: 200 })
  title: string;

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

  @Column({
    type: 'enum',
    enum: SuggestionType,
    default: SuggestionType.SUGGESTION,
  })
  type: SuggestionType;

  @Column({ type: 'varchar', length: 20, nullable: true })
  category: SuggestionCategory | null;

  @Column({
    type: 'enum',
    enum: SuggestionStatus,
    default: SuggestionStatus.IN_PROGRESS,
  })
  status: SuggestionStatus;

  @Column({
    type: 'enum',
    enum: SuggestionPriority,
    default: SuggestionPriority.MEDIUM,
  })
  priority: SuggestionPriority;

  @Column({ type: 'boolean', default: false })
  isRead: boolean;

  @Column('text', { nullable: true })
  rejectionReason: string | null;

  @Column({ nullable: true })
  userId: string | null;

  @ManyToOne(() => User, { nullable: true, eager: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'userId' })
  user: User | null;

  @Column({ nullable: true })
  versionItemId: string | null;

  @ManyToOne(() => VersionItem, {
    nullable: true,
    eager: false,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'versionItemId' })
  versionItem: VersionItem | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
