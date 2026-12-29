export type StructuralRowIssue = {
  reasonCode: string;
  message: string;
};

export type StructuralRowInput = {
  type: 'concert' | 'festival' | 'tour';
  name?: string | null;
  lineup?: Array<{ name: string; artistId?: string | null }>;
  startDate: string;
  endDate?: string | null;
};

export function validateConcertRowShape(
  input: StructuralRowInput,
): StructuralRowIssue | null {
  if (input.endDate !== undefined && input.endDate !== null) {
    if (input.endDate < input.startDate) {
      return {
        reasonCode: 'INVALID_DATE_RANGE',
        message: 'The end date is earlier than the start date',
      };
    }
  }
  if (input.type === 'concert') {
    if (!input.lineup || input.lineup.length === 0) {
      return {
        reasonCode: 'MISSING_LINEUP',
        message: 'Concert rows require at least one lineup artist',
      };
    }
    return null;
  }
  if (
    input.name === undefined ||
    input.name === null ||
    input.name.trim().length === 0
  ) {
    return {
      reasonCode: 'MISSING_NAME',
      message: `${input.type === 'festival' ? 'Festival' : 'Tour'} rows require a name`,
    };
  }
  return null;
}
