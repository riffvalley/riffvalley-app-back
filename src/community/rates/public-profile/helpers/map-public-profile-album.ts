import { PublicProfileAlbumDto } from '../dto/public-profile-response.dto';

export interface PublicProfileAlbumProjection {
  discId: string;
  title: string;
  coverUrl: string | null;
  artistId: string | null;
  artistName: string | null;
  rating: number | string;
}

export function mapPublicProfileAlbum(
  row: PublicProfileAlbumProjection,
): PublicProfileAlbumDto {
  const rating = Number(row.rating);
  if (!Number.isFinite(rating) || rating < 0 || rating > 10) {
    throw new Error('Public profile album score must be a valid Rate score.');
  }
  if ((row.artistId === null) !== (row.artistName === null)) {
    throw new Error(
      'Public profile album artist identity and name are inconsistent.',
    );
  }

  return {
    discId: row.discId,
    title: row.title,
    coverUrl: row.coverUrl,
    artist:
      row.artistId === null
        ? null
        : { id: row.artistId, name: requireValue(row.artistName) },
    rating,
  };
}

function requireValue(value: string | null): string {
  if (value === null) {
    throw new Error('Artist name must be present when its identity exists.');
  }
  return value;
}
