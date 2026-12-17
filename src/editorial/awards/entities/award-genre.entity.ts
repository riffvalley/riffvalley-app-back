import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { AwardGenreEdition } from './award-genre-edition.entity';

@Entity('award_genres')
export class AwardGenre {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_award_genres',
  })
  id: string;

  @Column('text')
  title: string;

  @Column('text', { default: '' })
  description: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @OneToMany(() => AwardGenreEdition, (edition) => edition.awardGenre, {
    eager: false,
  })
  editions: AwardGenreEdition[];
}
