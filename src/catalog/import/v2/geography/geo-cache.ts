import { DataSource } from 'typeorm';

export type GeoCacheUpsert = {
  key: string;
  localityId: string | null;
  status: 'resolved' | 'not_found' | 'transient_error' | 'needs_review';
  latitude: number | null;
  longitude: number | null;
  osmType: string | null;
  osmId: string | null;
  lastError: string | null;
  nextRetryAt: Date | null;
  query: string;
};

export async function upsertGeoCache(
  dataSource: DataSource,
  entry: GeoCacheUpsert,
): Promise<void> {
  await dataSource.query(
    `INSERT INTO geo_lookup_cache
       (key, kind, locality_id, status, latitude, longitude, osm_type, osm_id,
        attempts, last_error, last_attempt_at, next_retry_at, query)
     VALUES ($1, 'locality', $2, $3, $4, $5, $6, $7, 1, $8, clock_timestamp(), $9, $10)
     ON CONFLICT (key) DO UPDATE SET
       locality_id = COALESCE(EXCLUDED.locality_id, geo_lookup_cache.locality_id),
       status = EXCLUDED.status,
       latitude = COALESCE(EXCLUDED.latitude, geo_lookup_cache.latitude),
       longitude = COALESCE(EXCLUDED.longitude, geo_lookup_cache.longitude),
       osm_type = COALESCE(EXCLUDED.osm_type, geo_lookup_cache.osm_type),
       osm_id = COALESCE(EXCLUDED.osm_id, geo_lookup_cache.osm_id),
       attempts = geo_lookup_cache.attempts + 1,
       last_error = EXCLUDED.last_error,
       last_attempt_at = clock_timestamp(),
       next_retry_at = EXCLUDED.next_retry_at,
       query = EXCLUDED.query,
       updated_at = clock_timestamp()`,
    [
      entry.key,
      entry.localityId,
      entry.status,
      entry.latitude,
      entry.longitude,
      entry.osmType,
      entry.osmId,
      entry.lastError,
      entry.nextRetryAt,
      entry.query,
    ],
  );
}
