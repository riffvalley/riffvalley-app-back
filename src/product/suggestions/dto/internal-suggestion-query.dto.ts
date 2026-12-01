import { IsEnum, IsOptional } from 'class-validator';
import { InternalArea } from '../../audience/internal-area';
import {
  SuggestionStatus,
  SuggestionType,
} from '../entities/suggestion.entity';

export class InternalSuggestionQueryDto {
  @IsEnum(SuggestionType)
  @IsOptional()
  type?: SuggestionType;

  @IsEnum(SuggestionStatus)
  @IsOptional()
  status?: SuggestionStatus;

  @IsEnum(InternalArea)
  @IsOptional()
  internalArea?: InternalArea;
}
