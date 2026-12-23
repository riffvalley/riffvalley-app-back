import { User } from '../../../identity/auth/entities/user.entity';
import { VersionItem } from '../../versions/entities/version-item.entity';
import { Suggestion } from '../entities/suggestion.entity';

export type PublicSuggestion = Pick<
  Suggestion,
  | 'id'
  | 'title'
  | 'description'
  | 'type'
  | 'category'
  | 'status'
  | 'priority'
  | 'isRead'
  | 'rejectionReason'
  | 'userId'
  | 'versionItemId'
  | 'createdAt'
  | 'updatedAt'
> & {
  user: Pick<User, 'id' | 'username' | 'image'> | null;
  versionItem: Pick<VersionItem, 'id' | 'type' | 'description'> | null;
};
