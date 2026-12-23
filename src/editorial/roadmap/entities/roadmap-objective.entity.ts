import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { RoadmapLabel } from './roadmap-label.entity';
import { RoadmapVersion } from './roadmap-version.entity';

@Entity('roadmap_objectives')
@Unique('UQ_roadmap_objectives_version_order', ['versionId', 'order'], {
  deferrable: 'INITIALLY DEFERRED',
})
@Index('IDX_roadmap_objectives_labelId', ['labelId'])
@Check('CHK_roadmap_objectives_order', '"order" >= 0')
export class RoadmapObjective {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_roadmap_objectives',
  })
  id: string;

  @Column('uuid')
  versionId: string;

  @ManyToOne(() => RoadmapVersion, (version) => version.objectives, {
    nullable: false,
    eager: false,
    onDelete: 'CASCADE',
    onUpdate: 'NO ACTION',
  })
  @JoinColumn({
    name: 'versionId',
    foreignKeyConstraintName: 'FK_roadmap_objectives_version',
  })
  version: RoadmapVersion;

  @Column({ type: 'varchar', length: 255 })
  title: string;

  @Column('text')
  description: string;

  @Column('uuid', { nullable: true })
  labelId: string | null;

  @ManyToOne(() => RoadmapLabel, (label) => label.objectives, {
    nullable: true,
    eager: false,
    onDelete: 'SET NULL',
    onUpdate: 'NO ACTION',
  })
  @JoinColumn({
    name: 'labelId',
    foreignKeyConstraintName: 'FK_roadmap_objectives_label',
  })
  label: RoadmapLabel | null;

  @Column('integer')
  order: number;

  @Column('boolean', { default: false })
  completed: boolean;
}
