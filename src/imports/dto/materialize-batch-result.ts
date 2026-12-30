export type MaterializeEntityStatus =
  | 'created'
  | 'existing'
  | 'ambiguous'
  | 'invalid'
  | 'conflict'
  | 'failed';

export interface MaterializeEntityIdentity {
  id: string;
  name: string;
}

export interface MaterializeEntityResult {
  key: string;
  status: MaterializeEntityStatus;
  entity: MaterializeEntityIdentity | null;
  code?: string;
  message?: string;
  candidates?: MaterializeEntityIdentity[];
  replayed?: true;
}

export interface MaterializeBatchSummary {
  total: number;
  created: number;
  existing: number;
  replayed: number;
  ambiguous: number;
  invalid: number;
  conflict: number;
  failed: number;
}

export interface MaterializeBatchResponse {
  batchId: string;
  summary: MaterializeBatchSummary;
  localities: MaterializeEntityResult[];
  venues: MaterializeEntityResult[];
  artists: MaterializeEntityResult[];
  tours: MaterializeEntityResult[];
}
