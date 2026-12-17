export interface AwardEditionSummaryView {
  id: string;
  year: number;
  isPublished: boolean;
  discCount: number;
}

export interface AwardGenreAdminView {
  id: string;
  title: string;
  description: string;
  editions: AwardEditionSummaryView[];
}

export interface AwardEditionDiscView {
  id: string;
  name: string;
  image: string | null;
  link: string | null;
  position: number;
  artist: {
    id: string;
    name: string;
    country: { id: string; name: string; isoCode: string | null } | null;
  } | null;
}

export interface AwardEditionAdminView {
  id: string;
  awardGenreId: string;
  year: number;
  isPublished: boolean;
  createdAt: Date;
  updatedAt: Date;
  discs: AwardEditionDiscView[];
}

export interface AwardGenrePublicSummaryView {
  id: string;
  title: string;
  description: string;
  years: number[];
}

export interface AwardGenrePublicDetailView {
  id: string;
  title: string;
  description: string;
  year: number;
  discs: AwardEditionDiscView[];
}
