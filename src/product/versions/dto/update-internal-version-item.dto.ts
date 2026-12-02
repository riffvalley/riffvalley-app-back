import { PartialType } from '@nestjs/mapped-types';
import { CreateInternalVersionItemDto } from './create-internal-version-item.dto';

/** Administrative updates for internal items; audience and state are immutable here. */
export class UpdateInternalVersionItemDto extends PartialType(
  CreateInternalVersionItemDto,
) {}
