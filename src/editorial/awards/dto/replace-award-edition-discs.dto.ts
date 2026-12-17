import { IsArray, IsUUID, ArrayMaxSize, ArrayUnique } from 'class-validator';

export class ReplaceAwardEditionDiscsDto {
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  discIds: string[];
}
