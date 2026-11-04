// user-locations.dto.ts
import { IsArray, IsOptional, IsUUID } from 'class-validator';

export class SetUserLocationsDto {
  /** Replaces the member's locations; empty clears them. */
  @IsArray()
  @IsUUID('7', { each: true })
  locationIds!: string[];

  /** One of locationIds; defaults to the first. */
  @IsUUID('7')
  @IsOptional()
  homeLocationId?: string;
}

export class SetCurrentLocationDto {
  @IsUUID('7')
  locationId!: string;
}
