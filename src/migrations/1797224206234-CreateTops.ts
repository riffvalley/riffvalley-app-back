import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateTops1797224206234 implements MigrationInterface {
  name = 'CreateTops1797224206234';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "tops" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "title" text NOT NULL,
        "discId" uuid NOT NULL,
        "articleUrl" character varying(500),
        "date" date NOT NULL,
        "instagramUrl" character varying(500),
        "coverKey" character varying(1024),
        "isPublished" boolean NOT NULL DEFAULT false,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_tops" PRIMARY KEY ("id"),
        CONSTRAINT "FK_tops_disc" FOREIGN KEY ("discId")
          REFERENCES "disc"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "tops"');
  }
}
