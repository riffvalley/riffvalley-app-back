import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  AsyncJobHandler,
  AsyncJobItemContext,
} from 'src/async-jobs/handlers/async-job-handler';
import { AsyncJobHandlerRegistry } from 'src/async-jobs/registry/async-job-handler-registry.service';
import { NominatimGeocoderService } from 'src/catalog/venues/localities/nominatim-geocoder.service';
import { Locality } from 'src/catalog/venues/entities/locality.entity';
import { AdministrativeRegion } from 'src/catalog/administrative-regions/entities/administrative-region.entity';
import { Country } from 'src/catalog/countries/entities/country.entity';
import { normalizeGeography } from 'src/catalog/geography/helpers/normalize-geography';
import {
  CATALOG_IMPORT_GEO_JOB_KIND,
  CatalogImportGeoService,
} from './catalog-import-geo.service';
import { upsertGeoCache } from './geo-cache';

type GeoCacheRow = {
  key: string;
  status: string;
  attempts: number;
  last_attempt_at: Date | string | null;
  next_retry_at: Date | string | null;
};

type LocalityLookupRow = {
  id: string;
  name: string;
  name_normalized: string;
  province: string | null;
  province_normalized: string;
  administrative_region_id: string;
  latitude: number | null;
  longitude: number | null;
  osm_type: string | null;
  osm_id: string | null;
  region_name: string;
  country_name: string;
};

const NOT_FOUND_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TRANSIENT_BASE_MS = 60 * 60 * 1000;
const TRANSIENT_MAX_MS = 24 * 60 * 60 * 1000;

function textValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/\s+/gu, ' ');
  return cleaned === '' ? null : cleaned;
}

@Injectable()
export class CatalogImportGeoHandler implements AsyncJobHandler, OnModuleInit {
  readonly kind = CATALOG_IMPORT_GEO_JOB_KIND;

  private readonly logger = new Logger(CatalogImportGeoHandler.name);

  constructor(
    private readonly registry: AsyncJobHandlerRegistry,
    private readonly dataSource: DataSource,
    private readonly geocoder: NominatimGeocoderService,
    private readonly geoService: CatalogImportGeoService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handleItem(context: AsyncJobItemContext): Promise<void> {
    const payload = context.itemPayload;
    const geoKey = textValue(payload['geoKey']);
    if (!geoKey) {
      throw new Error('Geo item is missing its lookup key');
    }
    const runId = textValue(payload['runId']);
    try {
      // Deliberately no transaction and no receipts here: every step below is
      // idempotent on the cache primary key, the external fetch runs through
      // the geocoder's own short-lived runner, and last-writer-wins converges.
      const cached = await this.loadCacheEntry(geoKey);
      if (cached && this.isFresh(cached)) return;

      const localityId = textValue(payload['localityId']);
      const city = textValue(payload['city']);
      const province = textValue(payload['province']);
      const regionId = textValue(payload['regionId']);
      const region = textValue(payload['region']);

      const resolved = await this.resolveLocality(
        geoKey,
        localityId,
        city,
        province,
        regionId,
        region,
      );
      if (!resolved) return;
      const { locality, localityId: realId } = resolved;
      if (locality.latitude !== null && locality.longitude !== null) {
        await this.storeResolved(geoKey, locality, realId);
        return;
      }
      if (!locality.name.trim()) {
        await this.storeNeedsReview(geoKey, realId, 'EMPTY_PLACE_NAME');
        return;
      }

      let result: Awaited<ReturnType<NominatimGeocoderService['geocode']>>;
      try {
        result = await this.geocoder.geocode(locality);
      } catch (error) {
        await this.storeTransientError(
          geoKey,
          realId,
          cached?.attempts ?? 0,
          error instanceof Error ? error.message : 'Geocoder call failed',
          this.describeQuery(locality),
        );
        throw error instanceof Error
          ? error
          : new Error('Geocoder call failed');
      }

      if (result.status === 'geocoded' || result.status === 'cached') {
        await this.storeResolved(geoKey, locality, realId, result);
        return;
      }
      if (result.status === 'not_found') {
        await upsertGeoCache(this.dataSource, {
          key: geoKey,
          localityId: realId,
          status: 'not_found',
          latitude: null,
          longitude: null,
          osmType: null,
          osmId: null,
          lastError: 'Nominatim returned no match',
          nextRetryAt: new Date(Date.now() + NOT_FOUND_TTL_MS),
          query: this.describeQuery(locality),
        });
        return;
      }
      if (result.status === 'ambiguous') {
        await this.storeNeedsReview(geoKey, realId, 'AMBIGUOUS_MATCH');
        return;
      }
      await this.storeTransientError(
        geoKey,
        realId,
        cached?.attempts ?? 0,
        'Nominatim temporarily unavailable',
        this.describeQuery(locality),
      );
      throw new Error('Nominatim temporarily unavailable');
    } finally {
      if (runId) {
        try {
          await this.geoService.finalizeGeoRunIfQuiet(runId);
        } catch (error: unknown) {
          this.logger.warn(
            `finalize failed for geo run ${runId}: ${
              error instanceof Error ? error.message : 'unknown'
            }`,
          );
        }
      }
    }
  }

  private async loadCacheEntry(key: string): Promise<GeoCacheRow | null> {
    const rows = (await this.dataSource.query(
      `SELECT key, status, attempts, last_attempt_at, next_retry_at
       FROM geo_lookup_cache
       WHERE key = $1`,
      [key],
    )) as GeoCacheRow[];
    return rows[0] ?? null;
  }

  private isFresh(entry: GeoCacheRow): boolean {
    if (entry.status === 'resolved' || entry.status === 'needs_review') {
      return true;
    }
    if (entry.status === 'not_found') {
      if (!entry.last_attempt_at) return false;
      return (
        Date.now() - new Date(entry.last_attempt_at).getTime() <
        NOT_FOUND_TTL_MS
      );
    }
    if (entry.status === 'transient_error') {
      if (!entry.next_retry_at) return false;
      return new Date(entry.next_retry_at).getTime() > Date.now();
    }
    return false;
  }

  private async resolveLocality(
    geoKey: string,
    localityId: string | null,
    city: string | null,
    province: string | null,
    regionId: string | null,
    regionName: string | null,
  ): Promise<{ locality: Locality; localityId: string | null } | null> {
    if (localityId) {
      const locality = await this.loadLocalityById(localityId);
      if (!locality) {
        await this.storeNeedsReview(geoKey, null, 'LOCALITY_ID_UNKNOWN');
        return null;
      }
      return { locality, localityId: locality.id };
    }
    if (!city) {
      await this.storeNeedsReview(geoKey, null, 'EMPTY_PLACE_NAME');
      return null;
    }
    const matches = await this.lookupLocalities(
      city,
      province,
      regionId,
      regionName,
    );
    if (matches.length === 1 && matches[0]) {
      const locality = this.toLocalityEntity(matches[0]);
      return { locality, localityId: locality.id };
    }
    if (matches.length > 1) {
      await this.storeNeedsReview(geoKey, null, 'LOCALITY_AMBIGUOUS');
      return null;
    }
    const region =
      regionId === null
        ? await this.loadRegionByName(regionName)
        : await this.loadRegionById(regionId);
    if (!region) {
      await this.storeNeedsReview(geoKey, null, 'LOCALITY_CONTEXT_REQUIRED');
      return null;
    }
    // Transient entity on purpose: text-only rows must never materialize a
    // catalog locality. The geocoder only reads its fields; its final UPDATE
    // targets a random id and matches zero rows.
    const transient = new Locality();
    transient.id = randomUUID();
    transient.name = city;
    transient.nameNormalized = normalizeGeography(city);
    transient.province = province;
    transient.provinceNormalized = normalizeGeography(province ?? '');
    transient.administrativeRegionId = region.id;
    transient.administrativeRegion = region;
    transient.latitude = null;
    transient.longitude = null;
    transient.osmType = null;
    transient.osmId = null;
    return { locality: transient, localityId: null };
  }

  private async loadLocalityById(id: string): Promise<Locality | null> {
    return this.dataSource.getRepository(Locality).findOne({
      where: { id },
      relations: { administrativeRegion: { country: true } },
    });
  }

  private async lookupLocalities(
    city: string,
    province: string | null,
    regionId: string | null,
    regionName: string | null,
  ): Promise<LocalityLookupRow[]> {
    const nameKey = normalizeGeography(city);
    const provinceKey = province ? normalizeGeography(province) : null;
    const matches = (await this.dataSource.query(
      `SELECT l.id, l.name, l.name_normalized, l.province, l.province_normalized,
              l.administrative_region_id, l.latitude, l.longitude,
              l.osm_type, l.osm_id, r.name AS region_name, c.name AS country_name
       FROM localities AS l
       JOIN administrative_regions AS r ON r.id = l.administrative_region_id
       JOIN country AS c ON c.id = r.country_id
       WHERE l.name_normalized = $1
         AND (l.province_normalized = $2 OR $2 IS NULL OR l.province_normalized = '')
         AND (l.administrative_region_id = $3 OR $3 IS NULL)`,
      [nameKey, provinceKey, regionId],
    )) as LocalityLookupRow[];
    if (regionId !== null || regionName === null || matches.length < 2) {
      return matches;
    }
    const regionKey = normalizeGeography(regionName);
    const narrowed = matches.filter(
      (match) => normalizeGeography(match.region_name) === regionKey,
    );
    return narrowed.length === 1 ? narrowed : matches;
  }

  private async loadRegionById(
    regionId: string,
  ): Promise<AdministrativeRegion | null> {
    return this.dataSource
      .getRepository(AdministrativeRegion)
      .findOne({ where: { id: regionId }, relations: { country: true } });
  }

  private async loadRegionByName(
    regionName: string | null,
  ): Promise<AdministrativeRegion | null> {
    if (regionName === null) return null;
    const rows = (await this.dataSource.query(
      `SELECT r.id
       FROM administrative_regions AS r
       WHERE r.name_normalized = $1`,
      [normalizeGeography(regionName)],
    )) as Array<{ id: string }>;
    if (rows.length !== 1 || !rows[0]) return null;
    return this.loadRegionById(rows[0].id);
  }

  private toLocalityEntity(row: LocalityLookupRow): Locality {
    const country = new Country();
    country.name = row.country_name;
    const region = new AdministrativeRegion();
    region.id = row.administrative_region_id;
    region.name = row.region_name;
    region.country = country;
    const locality = new Locality();
    locality.id = row.id;
    locality.name = row.name;
    locality.nameNormalized = row.name_normalized;
    locality.province = row.province;
    locality.provinceNormalized = row.province_normalized;
    locality.administrativeRegionId = row.administrative_region_id;
    locality.administrativeRegion = region;
    locality.latitude = row.latitude;
    locality.longitude = row.longitude;
    locality.osmType = row.osm_type;
    locality.osmId = row.osm_id;
    return locality;
  }

  private describeQuery(locality: Locality): string {
    return [
      locality.name,
      locality.province,
      locality.administrativeRegion?.name,
      locality.administrativeRegion?.country?.name,
    ]
      .filter((part): part is string => typeof part === 'string' && part !== '')
      .join(', ');
  }

  private async storeResolved(
    key: string,
    locality: Locality,
    localityId: string | null,
    result?: {
      latitude: number;
      longitude: number;
      osmType: string | null;
      osmId: string | null;
    },
  ): Promise<void> {
    await upsertGeoCache(this.dataSource, {
      key,
      localityId,
      status: 'resolved',
      latitude: result?.latitude ?? locality.latitude,
      longitude: result?.longitude ?? locality.longitude,
      osmType: result?.osmType ?? locality.osmType,
      osmId: result?.osmId ?? locality.osmId,
      lastError: null,
      nextRetryAt: null,
      query: this.describeQuery(locality),
    });
  }

  private async storeNeedsReview(
    key: string,
    localityId: string | null,
    code: string,
  ): Promise<void> {
    await upsertGeoCache(this.dataSource, {
      key,
      localityId,
      status: 'needs_review',
      latitude: null,
      longitude: null,
      osmType: null,
      osmId: null,
      lastError: code,
      nextRetryAt: null,
      query: key,
    });
  }

  private async storeTransientError(
    key: string,
    localityId: string | null,
    attempts: number,
    message: string,
    query: string,
  ): Promise<void> {
    const backoff = Math.min(
      TRANSIENT_MAX_MS,
      TRANSIENT_BASE_MS * 2 ** Math.max(0, attempts),
    );
    await upsertGeoCache(this.dataSource, {
      key,
      localityId,
      status: 'transient_error',
      latitude: null,
      longitude: null,
      osmType: null,
      osmId: null,
      lastError: message,
      nextRetryAt: new Date(Date.now() + backoff),
      query,
    });
  }
}
