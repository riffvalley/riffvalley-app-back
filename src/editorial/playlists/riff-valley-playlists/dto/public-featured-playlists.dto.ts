export class PublicFeaturedPlaylistDto {
  id!: string;
  name!: string;
  link!: string;
  imageUrl!: string | null;
}

export class PublicFeaturedPlaylistsDto {
  festivals!: PublicFeaturedPlaylistDto[];
  selections!: PublicFeaturedPlaylistDto[];
}
