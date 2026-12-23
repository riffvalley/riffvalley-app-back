import {
  Check,
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { RoadmapYear } from './roadmap-year.entity';
import { RoadmapObjective } from './roadmap-objective.entity';

@Entity('roadmap_versions')
@Unique('UQ_roadmap_versions_year_name', ['yearId', 'name'])
@Unique('UQ_roadmap_versions_year_order', ['yearId', 'order'], {
  deferrable: 'INITIALLY DEFERRED',
})
@Check('CHK_roadmap_versions_order', '"order" >= 0')
export class RoadmapVersion {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_roadmap_versions',
  })
  id: string;

  @Column('uuid')
  yearId: string;

  @ManyToOne(() => RoadmapYear, (year) => year.versions, {
    nullable: false,
    eager: false,
    onDelete: 'CASCADE',
    onUpdate: 'NO ACTION',
  })
  @JoinColumn({
    name: 'yearId',
    foreignKeyConstraintName: 'FK_roadmap_versions_year',
  })
  year: RoadmapYear;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column('integer')
  order: number;

  @Column({ type: 'date', nullable: true })
  targetDate: string | null;

  @OneToMany(() => RoadmapObjective, (objective) => objective.version, {
    eager: false,
  })
  objectives: RoadmapObjective[];
}
