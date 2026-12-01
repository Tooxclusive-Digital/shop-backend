// src/features/quote/quote.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Query,
  SetMetadata,
  UseGuards,
  Headers,
  ParseUUIDPipe,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { User } from 'src/domains/iam/types/user.type';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { CreateQuoteDto } from './dto/create-quote.dto';
import { UpdateQuoteDto } from './dto/update-quote.dto';
import { GetQuotesQueryDto } from './dto/get-quotes-query.dto';
import { ConvertQuoteToManualOrderDto } from './dto/convert-quote-to-manual-order.dto';
import { QuoteService } from 'src/domains/commerce/quote/quote.service';
import { CurrentUser } from '../../common/decorator/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { QuotePdfService } from 'src/domains/commerce/quote/quote-pdf.service';
import { QuoteBrandingService } from 'src/domains/commerce/quote/quote-branding.service';
import { UpdateQuoteBrandingDto } from './dto/update-quote-branding.dto';
import { QuoteSendService } from 'src/domains/commerce/quote/quote-send.service';
import { DealQuotesService } from 'src/domains/pipeline/deal-quotes.service';
import { SendQuoteDto } from './dto/send-quote.dto';

@Controller('quotes')
@UseGuards(JwtAuthGuard)
export class QuoteController extends BaseController {
  constructor(
    private readonly quoteService: QuoteService,
    private readonly quotePdfService: QuotePdfService,
    private readonly quoteBrandingService: QuoteBrandingService,
    private readonly quoteSendService: QuoteSendService,
    private readonly locationAccess: LocationAccessService,
    private readonly dealQuotes: DealQuotesService,
  ) {
    super();
  }

  @Get()
  @SetMetadata('permissions', ['quotes.read'])
  getQuotes(@CurrentUser() user: User, @Query() query: GetQuotesQueryDto) {
    return this.quoteService.findAll(user.companyId, query);
  }

  // NOTE: must come before ':quoteId' so it isn't swallowed by that route.
  @Get('status-counts')
  @SetMetadata('permissions', ['quotes.read'])
  getStatusCounts(
    @CurrentUser() user: User,
    @Query('storeId') storeId: string,
    @Query('locationId', new ParseUUIDPipe({ optional: true }))
    locationId?: string,
  ) {
    return this.quoteService.getStatusCounts(
      user.companyId,
      storeId,
      locationId,
    );
  }

  @Get('branding')
  @SetMetadata('permissions', ['quotes.read'])
  getQuoteBranding(
    @CurrentUser() user: User,
    @Query('storeId') storeId?: string,
  ) {
    return this.quoteBrandingService.getBranding(
      user.companyId,
      storeId ?? null,
    );
  }

  @Post('branding')
  @SetMetadata('permissions', ['quotes.update'])
  upsertQuoteBranding(
    @CurrentUser() user: User,
    @Body() dto: UpdateQuoteBrandingDto,
  ) {
    return this.quoteBrandingService.upsertBranding(user.companyId, dto);
  }

  @Get(':quoteId')
  @SetMetadata('permissions', ['quotes.read'])
  getQuoteById(@CurrentUser() user: User, @Param('quoteId') quoteId: string) {
    return this.quoteService.findOne(user.companyId, quoteId);
  }

  @Post()
  @SetMetadata('permissions', ['quotes.create'])
  async createQuote(
    @CurrentUser() user: User,
    @Body() dto: CreateQuoteDto,
    @Ip() ip: string,
  ) {
    const created = await this.quoteService.create(
      user.companyId,
      dto,
      user,
      ip,
    );
    // Straight onto a deal, before the quote's page opens on it. One made
    // from a deal's page has its deal already.
    const linked = created.dealId
      ? null
      : await this.dealQuotes.connectNewQuote(user, created.id, user, ip);
    return linked ? { ...created, dealId: linked.dealId } : created;
  }

  @Post(':quoteId/items')
  @SetMetadata('permissions', ['quotes.update'])
  addQuoteItems(
    @CurrentUser() user: User,
    @Param('quoteId') quoteId: string,
    @Body()
    dto: {
      items: {
        variantId?: string | null;
        quantity?: number;
      }[];
    },
    @Ip() ip: string,
  ) {
    return this.quoteService.addItems(
      user.companyId,
      quoteId,
      dto.items,
      user,
      ip,
    );
  }

  /**
   * Add a custom line item — an ad-hoc charge with no product/variant
   * behind it (e.g. a delivery fee, a bespoke service).
   */
  @Post(':quoteId/custom-items')
  @SetMetadata('permissions', ['quotes.update'])
  addQuoteCustomItem(
    @CurrentUser() user: User,
    @Param('quoteId') quoteId: string,
    @Body()
    dto: {
      name: string;
      unitPrice: number;
      quantity?: number;
      note?: string | null;
    },
    @Ip() ip: string,
  ) {
    return this.quoteService.addCustomItem(
      user.companyId,
      quoteId,
      dto,
      user,
      ip,
    );
  }

  /**
   * Update quantities and/or unit prices of quote items.
   *
   * Both fields are optional per item, so a caller can reprice without
   * touching quantity and vice versa.
   */
  @Patch(':quoteId/items')
  @SetMetadata('permissions', ['quotes.update'])
  updateQuoteItems(
    @CurrentUser() user: User,
    @Param('quoteId') quoteId: string,
    @Body()
    dto: {
      items: {
        itemId: string;
        quantity?: number;
        unitPriceMinor?: number;
        taxId?: string | null;
        taxExempt?: boolean;
        note?: string | null;
      }[];
    },
    @Ip() ip: string,
  ) {
    return this.quoteService.updateItems(
      user.companyId,
      quoteId,
      dto.items,
      user,
      ip,
    );
  }

  /**
   * Remove items from quote
   */
  @Delete(':quoteId/items')
  @SetMetadata('permissions', ['quotes.update'])
  removeQuoteItems(
    @CurrentUser() user: User,
    @Param('quoteId') quoteId: string,
    @Body()
    dto: {
      itemIds: string[];
    },
    @Ip() ip: string,
  ) {
    return this.quoteService.removeItems(
      user.companyId,
      quoteId,
      dto.itemIds,
      user,
      ip,
    );
  }

  /**
   * Update quote-level pricing: discount (flat or %), shipping, adjustment,
   * tax-inclusive mode — the Zoho-style header fields under the item table.
   */
  @Patch(':quoteId/pricing')
  @SetMetadata('permissions', ['quotes.update'])
  updateQuotePricing(
    @CurrentUser() user: User,
    @Param('quoteId') quoteId: string,
    @Body()
    dto: {
      discountMinor?: number;
      discountPercent?: number;
      shippingMinor?: number;
      adjustmentMinor?: number;
      taxInclusive?: boolean;
    },
    @Ip() ip: string,
  ) {
    return this.quoteService.updateQuotePricing(
      user.companyId,
      quoteId,
      dto,
      user,
      ip,
    );
  }

  @Patch(':quoteId')
  @SetMetadata('permissions', ['quotes.update'])
  updateQuote(
    @CurrentUser() user: User,
    @Param('quoteId') quoteId: string,
    @Body() dto: UpdateQuoteDto,
    @Ip() ip: string,
  ) {
    return this.quoteService.update(user.companyId, quoteId, dto, user, ip);
  }

  /**
   * Convert quote -> draft manual/POS order (adds items + links quote)
   */
  @Post(':quoteId/convert-to-order')
  @SetMetadata('permissions', ['quotes.update']) // or better: ['quotes.convert']
  async convertQuoteToOrder(
    @CurrentUser() user: User,
    @Param('quoteId') quoteId: string,
    @Body() dto: ConvertQuoteToManualOrderDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    await this.locationAccess.assertCanActAt(
      user,
      userAgent,
      dto.originInventoryLocationId,
    );
    return this.quoteService.convertToManualOrder(
      user.companyId,
      quoteId,
      dto,
      user,
      ip,
    );
  }

  @Post(':quoteId/send-to-zoho')
  @SetMetadata('permissions', ['quotes.update']) // or better: ['quotes.convert']
  sendToZoho(
    @CurrentUser() user: User,
    @Param('quoteId') quoteId: string,
    @Ip() ip: string,
  ) {
    return this.quoteService.sendToZoho(user.companyId, quoteId, user, ip);
  }

  /** Email the quote PDF to its customer and record when it went out. */
  @Post(':quoteId/send')
  @SetMetadata('permissions', ['quotes.update'])
  sendToCustomer(
    @CurrentUser() user: User,
    @Param('quoteId') quoteId: string,
    @Body() dto: SendQuoteDto,
    @Ip() ip: string,
  ) {
    return this.quoteSendService.sendToCustomer(
      user.companyId,
      quoteId,
      dto,
      user,
      ip,
    );
  }

  @Post(':quoteId/pdf')
  @SetMetadata('permissions', ['quotes.read'])
  generateQuotePdf(
    @CurrentUser() user: User,
    @Param('quoteId') quoteId: string,
  ) {
    return this.quotePdfService.generateAndUploadPdf({
      companyId: user.companyId,
      generatedBy: user.id,
      quoteId,
    });
  }

  @Delete(':quoteId')
  @SetMetadata('permissions', ['quotes.delete'])
  deleteQuote(
    @CurrentUser() user: User,
    @Param('quoteId') quoteId: string,
    @Ip() ip: string,
  ) {
    return this.quoteService.remove(user.companyId, quoteId, user, ip);
  }
}
