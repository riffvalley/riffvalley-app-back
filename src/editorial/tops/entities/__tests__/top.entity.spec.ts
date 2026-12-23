import { DataSource, getMetadataArgsStorage } from 'typeorm';
import { EntityMetadataBuilder } from 'typeorm/metadata-builder/EntityMetadataBuilder';
import { Disc } from '../../../../catalog/discs/entities/disc.entity';
import { Top } from '../top.entity';

describe('Top ORM metadata', () => {
  it('matches the approved table, column, relation, and constraint contract', () => {
    const dataSource = new DataSource({
      type: 'postgres',
      entities: ['src/**/*.entity.ts'],
    });
    const metadata = new EntityMetadataBuilder(
      dataSource,
      getMetadataArgsStorage(),
    )
      .build()
      .find((entity) => entity.target === Top);

    expect(metadata).toBeDefined();
    if (!metadata) throw new Error('Top TypeORM metadata was not built');

    expect(metadata.tableName).toBe('tops');
    expect(metadata.columns.map((column) => column.propertyName)).toEqual([
      'id',
      'title',
      'discId',
      'articleUrl',
      'date',
      'editionYear',
      'instagramUrl',
      'coverKey',
      'isPublished',
      'createdAt',
      'updatedAt',
    ]);
    expect(metadata.columns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          propertyName: 'title',
          type: 'text',
          isNullable: false,
        }),
        expect.objectContaining({
          propertyName: 'discId',
          type: 'uuid',
          isNullable: false,
        }),
        expect.objectContaining({
          propertyName: 'articleUrl',
          type: 'varchar',
          length: '500',
          isNullable: true,
        }),
        expect.objectContaining({
          propertyName: 'date',
          type: 'date',
          isNullable: false,
        }),
        expect.objectContaining({
          propertyName: 'editionYear',
          type: 'integer',
          isNullable: false,
        }),
        expect.objectContaining({
          propertyName: 'instagramUrl',
          type: 'varchar',
          length: '500',
          isNullable: true,
        }),
        expect.objectContaining({
          propertyName: 'coverKey',
          type: 'varchar',
          length: '1024',
          isNullable: true,
        }),
        expect.objectContaining({
          propertyName: 'isPublished',
          type: 'boolean',
          default: false,
          isNullable: false,
        }),
        expect.objectContaining({
          propertyName: 'createdAt',
          type: 'timestamptz',
          isNullable: false,
        }),
        expect.objectContaining({
          propertyName: 'updatedAt',
          type: 'timestamptz',
          isNullable: false,
        }),
      ]),
    );

    expect(
      metadata.primaryColumns.map((column) => column.propertyName),
    ).toEqual(['id']);
    expect(metadata.primaryColumns[0].generationStrategy).toBe('uuid');
    expect(metadata.primaryColumns[0].primaryKeyConstraintName).toBe('PK_tops');
    expect(metadata.foreignKeys).toEqual([
      expect.objectContaining({
        name: 'FK_tops_disc',
        columnNames: ['discId'],
        referencedTablePath: 'disc',
        onDelete: 'NO ACTION',
        onUpdate: 'NO ACTION',
      }),
    ]);

    const discRelation = metadata.relations.find(
      (relation) => relation.propertyName === 'disc',
    );
    expect(discRelation).toMatchObject({
      isManyToOne: true,
      isNullable: false,
      isCascadeInsert: false,
      isCascadeUpdate: false,
      isCascadeRemove: false,
    });
    expect(
      getMetadataArgsStorage().relations.some(
        (relation) =>
          relation.target === Disc && relation.propertyName === 'tops',
      ),
    ).toBe(false);
    expect(metadata.uniques).toHaveLength(0);
    expect(metadata.indices).toHaveLength(0);
    expect(metadata.checks).toEqual([
      expect.objectContaining({
        name: 'CHK_tops_editionYear',
        expression: '"editionYear" BETWEEN 2020 AND 9999',
      }),
    ]);
    expect(metadata.columns.map((column) => column.propertyName)).not.toEqual(
      expect.arrayContaining(['year', 'sortOrder']),
    );
  });
});
