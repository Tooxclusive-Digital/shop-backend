import { IsString, IsNotEmpty } from 'class-validator';

export class BulkAssignImageDto {
  @IsString()
  @IsNotEmpty()
  imageId: string;

  // The option value to match against — e.g. "Blood Orange". Every
  // active variant whose option1/2/3 equals this value gets imageId
  // set, regardless of its other option values (size, etc).
  @IsString()
  @IsNotEmpty()
  optionValue: string;
}
