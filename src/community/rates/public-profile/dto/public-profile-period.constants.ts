export const PUBLIC_PROFILE_FIRST_RANKING_YEAR = 2025;
export const PUBLIC_PROFILE_RECENT_RATINGS_LIMIT = 5;

export function getPublicProfileCurrentYear(): number {
  return new Date().getUTCFullYear();
}
