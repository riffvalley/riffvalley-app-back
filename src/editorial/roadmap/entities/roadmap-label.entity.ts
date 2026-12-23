import {
  Column,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { RoadmapObjective } from './roadmap-objective.entity';

@Entity('roadmap_labels')
@Unique('UQ_roadmap_labels_name', ['name'])
export class RoadmapLabel {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_roadmap_labels',
  })
  id: string;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column({ type: 'varchar', length: 50 })
  color: string;

  @OneToMany(() => RoadmapObjective, (objective) => objective.label, {
    eager: false,
  })
  objectives: RoadmapObjective[];
}
