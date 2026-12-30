export interface InspectBatchIdentity {
  id: string;
  name: string;
}

export interface InspectBatchLocalityContext {
  id: string;
  name: string;
  province: string | null;
  country: InspectBatchIdentity;
  administrativeRegion: InspectBatchIdentity;
}

export interface InspectBatchLocalityResult {
  index: number;
  input: {
    name: string;
    countryId: string;
    administrativeRegionId?: string;
    province?: string;
  };
  status: 'existing' | 'new' | 'ambiguous' | 'invalid';
  code?: string;
  locality?: InspectBatchLocalityContext;
  candidates: InspectBatchLocalityContext[];
  requiresAdministrativeRegionId?: boolean;
}

export interface InspectBatchArtistResult {
  index: number;
  name: string;
  artist: InspectBatchIdentity | null;
  entity: InspectBatchIdentity | null;
  status: 'existing' | 'new' | 'ambiguous' | 'invalid';
  code?: string;
  candidates: InspectBatchIdentity[];
}

export type InspectBatchVenueStatus =
  | 'existing'
  | 'new'
  | 'ambiguous'
  | 'unresolved';

export interface InspectBatchVenueResult {
  index: number;
  name: string;
  localityIndex: number;
  localityId: string | null;
  venue: InspectBatchIdentity | null;
  entity: InspectBatchIdentity | null;
  status: InspectBatchVenueStatus;
  code?: string;
  candidates: InspectBatchIdentity[];
}

export interface InspectBatchTourResult {
  index: number;
  name: string;
  status: 'existing' | 'new' | 'ambiguous' | 'invalid';
  code?: string;
  entity?: InspectBatchIdentity;
  candidates: InspectBatchIdentity[];
}

export interface InspectBatchResponse {
  localities: { results: InspectBatchLocalityResult[] };
  artists: { results: InspectBatchArtistResult[] };
  venues: { results: InspectBatchVenueResult[] };
  tours: { results: InspectBatchTourResult[] };
}
