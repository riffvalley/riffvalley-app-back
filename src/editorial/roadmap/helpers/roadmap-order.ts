import { BadRequestException } from '@nestjs/common';

export const ROADMAP_MAX_ORDER = 2_147_483_647;

export function assertOrderInRange(
  order: number,
  maximum: number,
  label: string,
): void {
  if (!Number.isInteger(order) || order < 0 || order > maximum) {
    throw new BadRequestException(
      `${label} order must be an integer between 0 and ${maximum}`,
    );
  }
}

export function insertIdAtOrder(
  ids: string[],
  id: string,
  order: number,
  label = 'Roadmap item',
): string[] {
  assertOrderInRange(order, ids.length, label);
  return [...ids.slice(0, order), id, ...ids.slice(order)];
}

export function moveIdToOrder(
  ids: string[],
  id: string,
  order: number,
  label = 'Roadmap item',
): string[] {
  if (!ids.includes(id)) {
    throw new BadRequestException(`${label} is not part of the ordered list`);
  }
  assertOrderInRange(order, ids.length - 1, label);
  const reordered = ids.filter((currentId) => currentId !== id);
  reordered.splice(order, 0, id);
  return reordered;
}

export function assertReorderedObjectiveIds(
  currentIds: string[],
  requestedIds: string[],
): void {
  const currentSet = new Set(currentIds);
  const requestedSet = new Set(requestedIds);
  const sameSize =
    currentIds.length === requestedIds.length &&
    requestedSet.size === requestedIds.length &&
    currentSet.size === requestedSet.size;

  if (
    !sameSize ||
    [...requestedSet].some((objectiveId) => !currentSet.has(objectiveId))
  ) {
    throw new BadRequestException(
      'objectiveIds must include every objective in the version exactly once',
    );
  }
}
