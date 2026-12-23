import {
  Check,
  Column,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { RoadmapVersion } from './roadmap-version.entity';

@Entity('roadmap_years')
@Unique('UQ_roadmap_years_year', ['year'])
@Check('CHK_roadmap_years_year', '"year" BETWEEN 1 AND 9999')
export class RoadmapYear {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_roadmap_years',
  })
  id: string;

  @Column('integer')
  year: number;

  @OneToMany(() => RoadmapVersion, (version) => version.year, {
    eager: false,
  })
  versions: RoadmapVersion[];
}
