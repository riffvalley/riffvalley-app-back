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
import { Disc } from '../../../catalog/discs/entities/disc.entity';

@Entity('tops')
@Check('CHK_tops_editionYear', '"editionYear" BETWEEN 2020 AND 9999')
export class Top {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_tops',
  })
  id: string;

  @Column('text')
  title: string;

  @Column('uuid')
  discId: string;

  @ManyToOne(() => Disc, {
    nullable: false,
    eager: false,
    onDelete: 'NO ACTION',
    onUpdate: 'NO ACTION',
  })
  @JoinColumn({
    name: 'discId',
    foreignKeyConstraintName: 'FK_tops_disc',
  })
  disc: Disc;

  @Column({ type: 'varchar', length: 500, nullable: true })
  articleUrl: string | null;

  /** PostgreSQL DATE is represented as YYYY-MM-DD, without timezone conversion. */
  @Column({ type: 'date' })
  date: string;

  @Column({ type: 'integer' })
  editionYear: number;

  @Column({ type: 'varchar', length: 500, nullable: true })
  instagramUrl: string | null;

  @Column({ type: 'varchar', length: 1024, nullable: true })
  coverKey: string | null;

  @Column({ type: 'boolean', default: false })
  isPublished: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
