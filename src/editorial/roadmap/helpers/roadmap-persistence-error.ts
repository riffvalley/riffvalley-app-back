import { BadRequestException, ConflictException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

const UNIQUE_CONSTRAINT_MESSAGES: Record<string, string> = {
  UQ_roadmap_years_year: 'Roadmap year already exists',
  UQ_roadmap_versions_year_name:
    'A roadmap version with this name already exists for the year',
  UQ_roadmap_versions_year_order:
    'A roadmap version with this order already exists for the year',
  UQ_roadmap_objectives_version_order:
    'A roadmap objective with this order already exists in this version',
  UQ_roadmap_labels_name: 'Roadmap label with this name already exists',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizedDriverError(error: unknown): unknown {
  if (error instanceof QueryFailedError) {
    const driverError: unknown = error.driverError;
    return driverError;
  }
  return error;
}

export function rethrowRoadmapPersistenceError(error: unknown): never {
  const normalized = normalizedDriverError(error);
  if (isRecord(normalized)) {
    const code = normalized.code;
    const constraint =
      typeof normalized.constraint === 'string'
        ? normalized.constraint
        : undefined;

    if (code === '23505') {
      const message = constraint
        ? UNIQUE_CONSTRAINT_MESSAGES[constraint]
        : undefined;
      throw new ConflictException(
        message ?? 'A roadmap record with the same unique value already exists',
      );
    }

    if (code === '23503') {
      throw new ConflictException(
        'The referenced roadmap record no longer exists',
      );
    }

    if (code === '23514') {
      throw new BadRequestException(
        'The roadmap value violates a database constraint',
      );
    }
  }

  throw error;
}
