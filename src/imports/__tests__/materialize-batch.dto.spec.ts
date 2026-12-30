import { ValidationPipe } from '@nestjs/common';
import {
  MAX_MATERIALIZE_BATCH_ITEMS,
  MaterializeBatchDto,
} from '../dto/materialize-batch.dto';

const BATCH_ID = '1ab1221b-5907-4070-8191-001821dd12c8';
const COUNTRY_ID = 'c5dce76c-04b2-4b2b-8ca4-bb7365e86783';
const REGION_ID = 'd6edf87d-15d3-4d3d-9d5d-cc8476f97894';
const LOCALITY_ID = 'e7fee98e-26d4-4d4d-ae6e-dd9587aa8995';

function key(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

describe('MaterializeBatchDto', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const transform = (body: object) =>
    pipe.transform(body, { type: 'body', metatype: MaterializeBatchDto });

  it('accepts an empty batch with only a batchId', async () => {
    await expect(transform({ batchId: BATCH_ID })).resolves.toBeInstanceOf(
      MaterializeBatchDto,
    );
  });

  it('accepts one hundred items per collection', async () => {
    await expect(
      transform({
        batchId: BATCH_ID,
        localities: Array.from(
          { length: MAX_MATERIALIZE_BATCH_ITEMS },
          (_, index) => ({
            key: key(index),
            name: `City ${index}`,
            countryId: COUNTRY_ID,
            administrativeRegionId: REGION_ID,
          }),
        ),
        venues: Array.from(
          { length: MAX_MATERIALIZE_BATCH_ITEMS },
          (_, index) => ({
            key: key(index),
            name: `Hall ${index}`,
            localityId: LOCALITY_ID,
          }),
        ),
        artists: Array.from(
          { length: MAX_MATERIALIZE_BATCH_ITEMS },
          (_, index) => ({
            key: key(index),
            name: `Band ${index}`,
          }),
        ),
        tours: Array.from(
          { length: MAX_MATERIALIZE_BATCH_ITEMS },
          (_, index) => ({
            key: key(index),
            name: `Tour ${index}`,
          }),
        ),
      }),
    ).resolves.toBeInstanceOf(MaterializeBatchDto);
  });

  it('rejects more than one hundred items in any collection', async () => {
    const oversized = Array.from(
      { length: MAX_MATERIALIZE_BATCH_ITEMS + 1 },
      (_, index) => ({ key: key(index), name: `Band ${index}` }),
    );
    await expect(
      transform({ batchId: BATCH_ID, artists: oversized }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects a missing batchId and non-uuid keys', async () => {
    await expect(transform({ artists: [] })).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      transform({
        batchId: BATCH_ID,
        artists: [{ key: 'not-a-uuid', name: 'Band' }],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects unknown properties without touching the service', async () => {
    await expect(
      transform({
        batchId: BATCH_ID,
        countries: [{ key: key(0), name: 'Spain' }],
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      transform({
        batchId: BATCH_ID,
        artists: [{ key: key(0), name: 'Band', countryId: COUNTRY_ID }],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects blank names and oversized tour names', async () => {
    await expect(
      transform({
        batchId: BATCH_ID,
        artists: [{ key: key(0), name: '   ' }],
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      transform({
        batchId: BATCH_ID,
        tours: [{ key: key(0), name: 'T'.repeat(181) }],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
