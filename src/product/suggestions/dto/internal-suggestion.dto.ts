import { Suggestion } from '../entities/suggestion.entity';

/** Minimal response for the editor who created an internal report. */
export type InternalSuggestion = Pick<
  Suggestion,
  | 'id'
  | 'title'
  | 'description'
  | 'type'
  | 'internalArea'
  | 'status'
  | 'priority'
  | 'userId'
  | 'createdAt'
  | 'updatedAt'
>;
