import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { StorefrontReviewQueryDto } from './dto/storefront-review-query.dto';
import { CreateStorefrontReviewDto } from './dto/create-storefront-review.dto';
import { SubmitRequestReviewsDto } from './dto/submit-request-reviews.dto';
import { ReviewsService } from 'src/domains/reviews/reviews.service';
import { ReviewRequestsService } from 'src/domains/reviews/review-requests.service';
import { StorefrontGuard } from '../common/guard/storefront.guard';
import { CurrentCompanyId } from '../common/decorators/current-company-id.decorator';
import { CurrentStoreId } from '../common/decorators/current-store.decorator';

@Controller('catalog/reviews')
@UseGuards(StorefrontGuard)
export class ReviewsController extends BaseController {
  constructor(
    private readonly reviewsService: ReviewsService,
    private readonly requests: ReviewRequestsService,
  ) {
    super();
  }

  // ── A review link (from the email, or copied by the merchant) ──────────
  // The token is 24 random bytes, so it can't be guessed.

  @Get('request/:token')
  getRequest(
    @CurrentCompanyId() companyId: string,
    @Param('token') token: string,
  ) {
    return this.requests.getForCustomer(companyId, token);
  }

  @Post('request/:token')
  submitRequest(
    @CurrentCompanyId() companyId: string,
    @Param('token') token: string,
    @Body() dto: SubmitRequestReviewsDto,
  ) {
    return this.requests.submit(companyId, token, dto);
  }

  // ── Approved reviews ───────────────────────────────────────────────────

  @Get('storefront/service/:serviceId')
  listServiceReviews(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('serviceId', ParseUUIDPipe) serviceId: string,
    @Query() query: StorefrontReviewQueryDto,
  ) {
    return this.reviewsService.listStorefrontReviewsByService(
      companyId,
      storeId,
      serviceId,
      query,
    );
  }

  @Get('storefront/:productId')
  listStorefrontReviews(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Query() query: StorefrontReviewQueryDto,
  ) {
    return this.reviewsService.listStorefrontReviewsByProduct(
      companyId,
      storeId,
      productId,
      query,
    );
  }

  // ── The open "Write a review" form: held for the merchant ──────────────

  @Post('storefront/:productId')
  createStorefrontReview(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: CreateStorefrontReviewDto,
  ) {
    return this.reviewsService.createStorefrontReview(
      companyId,
      storeId,
      productId,
      dto,
    );
  }
}
