import { IsEnum, IsOptional } from 'class-validator';
import { InternalArea } from '../../audience/internal-area';

export enum InternalItemBoardState {
  PENDING = 'pending',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
}

/** Filters for the superadmin-only internal work board. */
export class InternalVersionItemsQueryDto {
  @IsOptional()
  @IsEnum(InternalItemBoardState)
  state?: InternalItemBoardState;

  @IsOptional()
  @IsEnum(InternalArea)
  internalArea?: InternalArea;
}
