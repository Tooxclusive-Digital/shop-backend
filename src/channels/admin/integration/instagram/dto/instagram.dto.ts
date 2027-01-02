import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';

export class InstagramStoreDto {
  @IsUUID()
  storeId!: string;
}

export class CompleteInstagramDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  state!: string;
}

export class ChooseInstagramDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  choice!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  accountId!: string;
}
