import {
  SetMetadata,
  Body,
  Ip,
  Controller,
  Post,
  HttpCode,
  HttpStatus,
  UseInterceptors,
  Get,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { ResponseInterceptor } from 'src/infrastructure/interceptor/error-interceptor';
import { AuditInterceptor } from 'src/channels/admin/audit/audit.interceptor';
import { Audit } from 'src/channels/admin/audit/audit.decorator';
import { CreateCompanyDto } from './dto/create-company.dto';
import { CompaniesService } from 'src/domains/companies/companies.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import { UpdateCompanyDto } from './dto/update-company.dto';
import { CreateCompanyGoogleDto } from './dto/create-company-google.dto';
import { AuthService } from 'src/domains/auth/services';
import { randomBytes } from 'crypto';

@UseInterceptors(AuditInterceptor)
@Controller('companies')
export class CompaniesController {
  constructor(
    private readonly companyService: CompaniesService,
    private readonly authService: AuthService,
  ) {}

  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(ResponseInterceptor)
  @Audit({ action: 'Register', entity: 'Authentication' })
  @Post('register')
  async Register(@Body() dto: CreateCompanyDto) {
    return this.companyService.register(dto);
  }

  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(ResponseInterceptor)
  @Audit({ action: 'Register', entity: 'Authentication' })
  @Post('register/google')
  async registerWithGoogle(@Body() dto: CreateCompanyGoogleDto) {
    const profile = this.authService.verifyGoogleSignupTicket(dto.ticket);

    // password is never used — Google is the credential; access via
    // password later requires a reset
    const password = randomBytes(24).toString('base64url');

    return this.companyService.register(
      {
        companyName: dto.companyName,
        slug: dto.slug,
        country: dto.country,
        // Listed explicitly because this path rebuilds the input field
        // by field rather than passing the dto through — omitting it
        // would silently drop the bookings entitlement for anyone who
        // signs up with Google.
        useCase: dto.useCase,
        firstName: dto.firstName ?? profile.firstName ?? 'Owner',
        lastName: dto.lastName ?? profile.lastName ?? '',
        email: profile.email,
        password,
        passwordConfirmation: password,
        allowMarketingEmails: dto.allowMarketingEmails,
      } as any,
      { emailPreVerified: true },
    );
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['stores.read'])
  async getPaymentSettings(@CurrentUser() user: User) {
    return this.companyService.getCompanyById(user.companyId);
  }

  @Patch()
  @UseGuards(JwtAuthGuard)
  @SetMetadata('permissions', ['stores.update'])
  async updateCompany(
    @CurrentUser() user: User,
    @Body() dto: UpdateCompanyDto,
    @Ip() ip: string,
  ) {
    return this.companyService.updateCompany(user.companyId, dto, {
      id: user.id,
      ip,
    });
  }
}
