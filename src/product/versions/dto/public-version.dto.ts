import { Version } from '../entities/version.entity';
import { VersionItem } from '../entities/version-item.entity';

export type PublicVersionItem = Pick<
  VersionItem,
  'id' | 'type' | 'description'
>;
export type PublicVersion = Pick<
  Version,
  | 'id'
  | 'version'
  | 'releaseDate'
  | 'notes'
  | 'link'
  | 'createdAt'
  | 'publishedAt'
> & {
  items: PublicVersionItem[];
};
