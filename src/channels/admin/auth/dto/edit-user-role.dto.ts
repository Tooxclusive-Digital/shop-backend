import { IsUUID } from 'class-validator';

export class EditUserRoleDto {
  @IsUUID()
  companyRoleId!: string;
}
