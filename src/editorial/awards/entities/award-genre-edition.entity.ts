import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { AwardGenre } from './award-genre.entity';
import { AwardGenreEditionDisc } from './award-genre-edition-disc.entity';

@Entity('award_genre_editions')
@Unique('UQ_award_genre_editions_genre_year', ['awardGenreId', 'year'])
@Check('CHK_award_genre_editions_year', '"year" BETWEEN 1 AND 9999')
export class AwardGenreEdition {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_award_genre_editions',
  })
  id: string;

  @Column('uuid')
  awardGenreId: string;

  @ManyToOne(() => AwardGenre, (awardGenre) => awardGenre.editions, {
    nullable: false,
    eager: false,
    onDelete: 'CASCADE',
    onUpdate: 'NO ACTION',
  })
  @JoinColumn({
    name: 'awardGenreId',
    foreignKeyConstraintName: 'FK_award_genre_editions_award_genre',
  })
  awardGenre: AwardGenre;

  @Column('integer')
  year: number;

  @Column('boolean', { default: false })
  isPublished: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @OneToMany(
    () => AwardGenreEditionDisc,
    (editionDisc) => editionDisc.edition,
    {
      eager: false,
    },
  )
  editionDiscs: AwardGenreEditionDisc[];
}
