import { DataSource, getMetadataArgsStorage } from 'typeorm';
import { EntityMetadataBuilder } from 'typeorm/metadata-builder/EntityMetadataBuilder';
import { RoadmapLabel } from '../roadmap-label.entity';
import { RoadmapObjective } from '../roadmap-objective.entity';
import { RoadmapVersion } from '../roadmap-version.entity';
import { RoadmapYear } from '../roadmap-year.entity';

function metadataFor<T>(target: new () => T) {
  const dataSource = new DataSource({
    type: 'postgres',
    entities: ['src/**/*.entity.ts'],
  });
  const metadata = new EntityMetadataBuilder(
    dataSource,
    getMetadataArgsStorage(),
  )
    .build()
    .find((entity) => entity.target === target);

  if (!metadata) {
    throw new Error(`TypeORM metadata was not built for ${target.name}`);
  }
  return metadata;
}

describe('Roadmap ORM metadata', () => {
  it('defines the four roadmap tables with the approved columns and primary keys', () => {
    const yearMetadata = metadataFor(RoadmapYear);
    const versionMetadata = metadataFor(RoadmapVersion);
    const objectiveMetadata = metadataFor(RoadmapObjective);
    const labelMetadata = metadataFor(RoadmapLabel);

    expect(yearMetadata.tableName).toBe('roadmap_years');
    expect(yearMetadata.columns.map((column) => column.propertyName)).toEqual([
      'id',
      'year',
    ]);
    expect(yearMetadata.primaryColumns[0].primaryKeyConstraintName).toBe(
      'PK_roadmap_years',
    );
    expect(yearMetadata.columns[0].generationStrategy).toBe('uuid');

    expect(versionMetadata.tableName).toBe('roadmap_versions');
    expect(
      versionMetadata.columns.map((column) => column.propertyName),
    ).toEqual(['id', 'yearId', 'name', 'order', 'targetDate']);
    expect(versionMetadata.primaryColumns[0].primaryKeyConstraintName).toBe(
      'PK_roadmap_versions',
    );
    expect(
      versionMetadata.columns.find(
        (column) => column.propertyName === 'targetDate',
      ),
    ).toMatchObject({
      type: 'date',
      isNullable: true,
    });

    expect(objectiveMetadata.tableName).toBe('roadmap_objectives');
    expect(
      objectiveMetadata.columns.map((column) => column.propertyName),
    ).toEqual([
      'id',
      'versionId',
      'title',
      'description',
      'labelId',
      'order',
      'completed',
    ]);
    expect(objectiveMetadata.primaryColumns[0].primaryKeyConstraintName).toBe(
      'PK_roadmap_objectives',
    );
    expect(
      objectiveMetadata.columns.find(
        (column) => column.propertyName === 'labelId',
      ),
    ).toMatchObject({
      type: 'uuid',
      isNullable: true,
    });
    expect(
      objectiveMetadata.columns.find(
        (column) => column.propertyName === 'completed',
      ),
    ).toMatchObject({
      type: 'boolean',
      default: false,
      isNullable: false,
    });

    expect(labelMetadata.tableName).toBe('roadmap_labels');
    expect(labelMetadata.columns.map((column) => column.propertyName)).toEqual([
      'id',
      'name',
      'color',
    ]);
    expect(labelMetadata.primaryColumns[0].primaryKeyConstraintName).toBe(
      'PK_roadmap_labels',
    );
  });

  it('defines hierarchy relations, reusable label relations, and controlled deletion actions', () => {
    const yearMetadata = metadataFor(RoadmapYear);
    const versionMetadata = metadataFor(RoadmapVersion);
    const objectiveMetadata = metadataFor(RoadmapObjective);
    const labelMetadata = metadataFor(RoadmapLabel);

    expect(
      yearMetadata.relations.find(
        (relation) => relation.propertyName === 'versions',
      ),
    ).toMatchObject({
      isOneToMany: true,
    });
    expect(
      versionMetadata.relations.find(
        (relation) => relation.propertyName === 'year',
      ),
    ).toMatchObject({
      isManyToOne: true,
      isNullable: false,
      onDelete: 'CASCADE',
    });
    expect(
      versionMetadata.relations.find(
        (relation) => relation.propertyName === 'objectives',
      ),
    ).toMatchObject({
      isOneToMany: true,
    });
    expect(
      objectiveMetadata.relations.find(
        (relation) => relation.propertyName === 'version',
      ),
    ).toMatchObject({
      isManyToOne: true,
      isNullable: false,
      onDelete: 'CASCADE',
    });
    expect(
      objectiveMetadata.relations.find(
        (relation) => relation.propertyName === 'label',
      ),
    ).toMatchObject({
      isManyToOne: true,
      isNullable: true,
      onDelete: 'SET NULL',
    });
    expect(
      labelMetadata.relations.find(
        (relation) => relation.propertyName === 'objectives',
      ),
    ).toMatchObject({
      isOneToMany: true,
    });

    expect(versionMetadata.foreignKeys).toEqual([
      expect.objectContaining({
        name: 'FK_roadmap_versions_year',
        columnNames: ['yearId'],
        referencedTablePath: 'roadmap_years',
        onDelete: 'CASCADE',
        onUpdate: 'NO ACTION',
      }),
    ]);
    expect(objectiveMetadata.foreignKeys).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'FK_roadmap_objectives_version',
          columnNames: ['versionId'],
          referencedTablePath: 'roadmap_versions',
          onDelete: 'CASCADE',
          onUpdate: 'NO ACTION',
        }),
        expect.objectContaining({
          name: 'FK_roadmap_objectives_label',
          columnNames: ['labelId'],
          referencedTablePath: 'roadmap_labels',
          onDelete: 'SET NULL',
          onUpdate: 'NO ACTION',
        }),
      ]),
    );
  });

  it('declares uniqueness, ordering checks, and the label lookup index', () => {
    const yearMetadata = metadataFor(RoadmapYear);
    const versionMetadata = metadataFor(RoadmapVersion);
    const objectiveMetadata = metadataFor(RoadmapObjective);
    const labelMetadata = metadataFor(RoadmapLabel);

    expect(yearMetadata.uniques).toEqual([
      expect.objectContaining({
        name: 'UQ_roadmap_years_year',
        columns: expect.arrayContaining([
          expect.objectContaining({ propertyName: 'year' }),
        ]),
      }),
    ]);
    expect(yearMetadata.checks).toEqual([
      expect.objectContaining({
        name: 'CHK_roadmap_years_year',
        expression: '"year" BETWEEN 1 AND 9999',
      }),
    ]);

    expect(versionMetadata.uniques.map((unique) => unique.name).sort()).toEqual(
      ['UQ_roadmap_versions_year_name', 'UQ_roadmap_versions_year_order'],
    );
    expect(
      versionMetadata.uniques.find(
        (unique) => unique.name === 'UQ_roadmap_versions_year_order',
      )?.deferrable,
    ).toBe('INITIALLY DEFERRED');
    expect(versionMetadata.checks).toEqual([
      expect.objectContaining({
        name: 'CHK_roadmap_versions_order',
        expression: '"order" >= 0',
      }),
    ]);

    expect(objectiveMetadata.uniques.map((unique) => unique.name)).toEqual([
      'UQ_roadmap_objectives_version_order',
    ]);
    expect(objectiveMetadata.uniques[0].deferrable).toBe('INITIALLY DEFERRED');
    expect(
      objectiveMetadata.uniques[0].columns.map((column) => column.propertyName),
    ).toEqual(['versionId', 'order']);
    expect(objectiveMetadata.checks).toEqual([
      expect.objectContaining({
        name: 'CHK_roadmap_objectives_order',
        expression: '"order" >= 0',
      }),
    ]);
    expect(objectiveMetadata.indices).toEqual([
      expect.objectContaining({
        name: 'IDX_roadmap_objectives_labelId',
        columns: expect.arrayContaining([
          expect.objectContaining({ propertyName: 'labelId' }),
        ]),
      }),
    ]);

    expect(labelMetadata.uniques).toEqual([
      expect.objectContaining({
        name: 'UQ_roadmap_labels_name',
        columns: expect.arrayContaining([
          expect.objectContaining({ propertyName: 'name' }),
        ]),
      }),
    ]);
  });
});
