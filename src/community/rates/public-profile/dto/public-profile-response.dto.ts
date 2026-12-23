export interface PublicProfileArtistDto {
  id: string;
  name: string;
}

export interface PublicProfileAlbumDto {
  discId: string;
  title: string;
  coverUrl: string | null;
  artist: PublicProfileArtistDto | null;
  rating: number;
}

export interface PublicProfileGenreDto {
  id: string;
  name: string;
  ratedDiscCount: number;
}

export interface PublicProfileResponseDto {
  user: {
    id: string;
    displayName: string;
    avatarUrl: string | null;
    joinedAt: string;
  };
  summary: {
    ratedDiscCount: number;
    averageRating: number | null;
    distinctArtistCount: number;
    distinctGenreCount: number;
  };
  period: number | 'all';
  communityRanking: {
    position: number | null;
    eligibleUsers: number;
  };
  favoriteAlbums: PublicProfileAlbumDto[];
  favoriteGenres: PublicProfileGenreDto[];
  recentRatings: Array<PublicProfileAlbumDto & { lastActivityAt: string }>;
}

export interface PublicProfileAlbumRankingResponseDto {
  year: number;
  items: PublicProfileAlbumDto[];
}
