import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  assertOrderInRange,
  assertReorderedObjectiveIds,
  insertIdAtOrder,
  moveIdToOrder,
} from '../helpers/roadmap-order';
import { rethrowRoadmapPersistenceError } from '../helpers/roadmap-persistence-error';
import { QueryFailedError } from 'typeorm';

describe('Roadmap ordering helpers', () => {
  it('inserts an id into a valid position including the append position', () => {
    expect(insertIdAtOrder(['a', 'b'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(insertIdAtOrder(['a', 'b'], 'c', 1)).toEqual(['a', 'c', 'b']);
    expect(insertIdAtOrder(['a', 'b'], 'c', 2)).toEqual(['a', 'b', 'c']);
    expect(() => insertIdAtOrder(['a'], 'b', 2)).toThrow(BadRequestException);
    expect(() => insertIdAtOrder(['a'], 'b', -1)).toThrow(BadRequestException);
  });

  it('moves an existing id to a valid position', () => {
    expect(moveIdToOrder(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a']);
    expect(moveIdToOrder(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveIdToOrder(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'b', 'c']);
    expect(() => moveIdToOrder(['a'], 'missing', 0)).toThrow(
      BadRequestException,
    );
    expect(() => moveIdToOrder(['a', 'b'], 'a', 2)).toThrow(
      BadRequestException,
    );
  });

  it('validates that a reorder payload contains the exact objective set', () => {
    expect(() =>
      assertReorderedObjectiveIds(['a', 'b'], ['b', 'a']),
    ).not.toThrow();
    expect(() => assertReorderedObjectiveIds([], [])).not.toThrow();
    expect(() => assertReorderedObjectiveIds(['a', 'b'], ['a'])).toThrow(
      BadRequestException,
    );
    expect(() => assertReorderedObjectiveIds(['a', 'b'], ['a', 'a'])).toThrow(
      BadRequestException,
    );
    expect(() => assertReorderedObjectiveIds(['a'], ['a', 'b'])).toThrow(
      BadRequestException,
    );
    expect(() => assertReorderedObjectiveIds(['a'], ['b'])).toThrow(
      BadRequestException,
    );
  });

  it('rejects negative and non-integer orders', () => {
    expect(() => assertOrderInRange(0, 0, 'Roadmap item')).not.toThrow();
    expect(() => assertOrderInRange(2, 2, 'Roadmap item')).not.toThrow();
    expect(() => assertOrderInRange(-1, 2, 'Roadmap item')).toThrow(
      BadRequestException,
    );
    expect(() => assertOrderInRange(1.5, 2, 'Roadmap item')).toThrow(
      BadRequestException,
    );
  });
});

describe('Roadmap persistence error mapping', () => {
  it('maps unique constraints to specific conflict messages', () => {
    const duplicate = new QueryFailedError(
      'INSERT',
      [],
      Object.assign(new Error('duplicate key'), {
        code: '23505',
        constraint: 'UQ_roadmap_years_year',
      }),
    );
    expect(() => rethrowRoadmapPersistenceError(duplicate)).toThrow(
      new ConflictException('Roadmap year already exists'),
    );
  });

  it('maps unknown unique, foreign key, and check violations', () => {
    expect(() => rethrowRoadmapPersistenceError({ code: '23505' })).toThrow(
      ConflictException,
    );
    expect(() => rethrowRoadmapPersistenceError({ code: '23503' })).toThrow(
      ConflictException,
    );
    expect(() => rethrowRoadmapPersistenceError({ code: '23514' })).toThrow(
      BadRequestException,
    );
  });

  it('rethrows non-database errors unchanged', () => {
    const error = new Error('unexpected');
    expect(() => rethrowRoadmapPersistenceError(error)).toThrow(error);
  });
});
