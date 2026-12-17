import { Transform } from 'class-transformer';
import { IsString } from 'class-validator';
import { IsNotEmpty } from 'class-validator';

const trimText = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateAwardGenreDto {
  @Transform(trimText)
  @IsString()
  @IsNotEmpty()
  title: string;

  @IsString()
  description: string;
}
