import { IsOptional, IsUUID } from 'class-validator';
import { CreateVersionItemDto } from './create-version-item.dto';

/** Public item creation from a report; omitted version means Backlog. */
export class CreateVersionItemFromSuggestionDto extends CreateVersionItemDto {
  @IsOptional()
  @IsUUID()
  versionId?: string;
}
