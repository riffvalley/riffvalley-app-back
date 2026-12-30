import { Injectable } from '@nestjs/common';
import { ArtistCatalogService } from '../catalog/artists/catalog/artist-catalog.service';
import { ToursService } from '../catalog/tours/tours.service';
import { LocalitiesService } from '../catalog/venues/localities/localities.service';
import { VenuesService } from '../catalog/venues/venues.service';
import { InspectBatchDto } from './dto/inspect-batch.dto';
import {
  InspectBatchArtistResult,
  InspectBatchResponse,
  InspectBatchVenueResult,
} from './dto/inspect-batch-result';

@Injectable()
export class ImportsService {
  constructor(
    private readonly localitiesService: LocalitiesService,
    private readonly artistCatalogService: ArtistCatalogService,
    private readonly venuesService: VenuesService,
    private readonly toursService: ToursService,
  ) {}

  async inspectBatch(dto: InspectBatchDto): Promise<InspectBatchResponse> {
    const localityInputs = dto.localities ?? [];
    const artistInputs = dto.artists ?? [];
    const venueInputs = dto.venues ?? [];
    const tourInputs = dto.tours ?? [];

    const localityInspection = await this.localitiesService.inspectBatch({
      localities: localityInputs,
    });

    const artistResolutions = await this.artistCatalogService.inspectExactNames(
      artistInputs.map((artist) => artist.name),
    );
    const artists: InspectBatchArtistResult[] = artistInputs.map(
      (input, index) => {
        const resolution = artistResolutions[index];
        const identity =
          resolution.status === 'existing' ? resolution.entity : null;
        return {
          index,
          name: input.name,
          artist: identity ? { id: identity.id, name: identity.name } : null,
          entity: identity ? { id: identity.id, name: identity.name } : null,
          status: resolution.status,
          ...('code' in resolution && resolution.code
            ? { code: resolution.code }
            : {}),
          candidates: resolution.candidates,
        };
      },
    );

    const venues = await this.inspectVenues(
      venueInputs.map((venue) => ({
        name: venue.name,
        localityIndex: venue.localityIndex,
      })),
      localityInspection.results,
    );

    const tourInspection = await this.toursService.resolveBatch(
      tourInputs.map((tour) => tour.name),
    );

    return {
      localities: { results: localityInspection.results },
      artists: { results: artists },
      venues: { results: venues },
      tours: { results: tourInspection.results },
    };
  }

  private async inspectVenues(
    inputs: Array<{ name: string; localityIndex: number }>,
    localityResults: Array<{ status: string; locality?: { id: string } }>,
  ): Promise<InspectBatchVenueResult[]> {
    const results: InspectBatchVenueResult[] = new Array(inputs.length);
    const resolvable: Array<{
      batchIndex: number;
      name: string;
      localityId: string;
    }> = [];

    inputs.forEach((input, index) => {
      const base = {
        index,
        name: input.name,
        localityIndex: input.localityIndex,
      };
      if (
        !Number.isInteger(input.localityIndex) ||
        input.localityIndex < 0 ||
        input.localityIndex >= localityResults.length
      ) {
        results[index] = {
          ...base,
          localityId: null,
          venue: null,
          entity: null,
          status: 'unresolved',
          code: 'VENUE_LOCALITY_INDEX_INVALID',
          candidates: [],
        };
        return;
      }
      const localityResult = localityResults[input.localityIndex];
      if (
        localityResult.status === 'existing' &&
        localityResult.locality !== undefined
      ) {
        resolvable.push({
          batchIndex: index,
          name: input.name,
          localityId: localityResult.locality.id,
        });
        return;
      }
      results[index] = {
        ...base,
        localityId: null,
        venue: null,
        entity: null,
        status: 'unresolved',
        code:
          localityResult.status === 'ambiguous'
            ? 'VENUE_LOCALITY_AMBIGUOUS'
            : localityResult.status === 'invalid'
              ? 'VENUE_LOCALITY_INVALID'
              : 'VENUE_LOCALITY_NEW',
        candidates: [],
      };
    });

    if (resolvable.length > 0) {
      const venueInspection = await this.venuesService.resolveBatch({
        venues: resolvable.map(({ name, localityId }) => ({
          name,
          localityId,
        })),
      });
      venueInspection.results.forEach((result, position) => {
        const work = resolvable[position];
        results[work.batchIndex] = {
          index: work.batchIndex,
          name: work.name,
          localityIndex: inputs[work.batchIndex].localityIndex,
          localityId: work.localityId,
          venue: result.venue,
          entity: result.venue
            ? { id: result.venue.id, name: result.venue.name }
            : null,
          status: result.status,
          ...('code' in result && result.code ? { code: result.code } : {}),
          candidates: result.candidates,
        };
      });
    }

    return results;
  }
}
