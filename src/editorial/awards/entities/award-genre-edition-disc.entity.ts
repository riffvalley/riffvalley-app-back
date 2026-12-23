import {
  Check,
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Disc } from '../../../catalog/discs/entities/disc.entity';
import { AwardGenreEdition } from './award-genre-edition.entity';

@Entity('award_genre_edition_discs')
@Unique('UQ_award_genre_edition_discs_edition_disc', ['editionId', 'discId'])
@Unique('UQ_award_genre_edition_discs_edition_position', [
  'editionId',
  'position',
])
@Check('CHK_award_genre_edition_discs_position', '"position" BETWEEN 1 AND 10')
export class AwardGenreEditionDisc {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_award_genre_edition_discs',
  })
  id: string;

  @Column('uuid')
  editionId: string;

  @ManyToOne(() => AwardGenreEdition, (edition) => edition.editionDiscs, {
    nullable: false,
    eager: false,
    onDelete: 'CASCADE',
    onUpdate: 'NO ACTION',
  })
  @JoinColumn({
    name: 'editionId',
    foreignKeyConstraintName: 'FK_award_genre_edition_discs_edition',
  })
  edition: AwardGenreEdition;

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
    foreignKeyConstraintName: 'FK_award_genre_edition_discs_disc',
  })
  disc: Disc;

  @Column('integer')
  position: number;
}
