import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAwardGenres1797506085000 implements MigrationInterface {
  name = 'CreateAwardGenres1797506085000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "award_genres" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "title" text NOT NULL,
        "description" text NOT NULL DEFAULT '',
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_award_genres" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "award_genre_editions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "awardGenreId" uuid NOT NULL,
        "year" integer NOT NULL,
        "isPublished" boolean NOT NULL DEFAULT false,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_award_genre_editions" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_award_genre_editions_genre_year" UNIQUE ("awardGenreId", "year"),
        CONSTRAINT "CHK_award_genre_editions_year" CHECK ("year" BETWEEN 1 AND 9999),
        CONSTRAINT "FK_award_genre_editions_award_genre" FOREIGN KEY ("awardGenreId")
          REFERENCES "award_genres"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "award_genre_edition_discs" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "editionId" uuid NOT NULL,
        "discId" uuid NOT NULL,
        "position" integer NOT NULL,
        CONSTRAINT "PK_award_genre_edition_discs" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_award_genre_edition_discs_edition_disc" UNIQUE ("editionId", "discId"),
        CONSTRAINT "UQ_award_genre_edition_discs_edition_position" UNIQUE ("editionId", "position"),
        CONSTRAINT "CHK_award_genre_edition_discs_position" CHECK ("position" BETWEEN 1 AND 10),
        CONSTRAINT "FK_award_genre_edition_discs_edition" FOREIGN KEY ("editionId")
          REFERENCES "award_genre_editions"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT "FK_award_genre_edition_discs_disc" FOREIGN KEY ("discId")
          REFERENCES "disc"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "award_genre_edition_discs"');
    await queryRunner.query('DROP TABLE "award_genre_editions"');
    await queryRunner.query('DROP TABLE "award_genres"');
  }
}
