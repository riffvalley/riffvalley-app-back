import { PartialType } from '@nestjs/mapped-types';
import { IsIn, IsOptional } from 'class-validator';
import { CreateInternalVersionItemDto } from './create-internal-version-item.dto';
import { DevState } from '../entities/version-item.entity';

/** Administrative updates for internal items; audience is immutable. */
export class UpdateInternalVersionItemDto extends PartialType(
  CreateInternalVersionItemDto,
) {
  @IsOptional()
  @IsIn([DevState.TODO, DevState.IN_PROGRESS, DevState.DONE])
  state?: DevState;
}
