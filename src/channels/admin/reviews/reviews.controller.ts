import {
  Controller,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Query,
  Body,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import {
  CreateReviewLinkDto,
  UpdateReviewDto,
  UpdateReviewSettingsDto,
} from './dto';
import { ReviewsService } from 'src/domains/reviews/reviews.service';
import { ReviewRequestsService } from 'src/domains/reviews/review-requests.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PlanGuard } from '../common/guards/plan.guard';
import { RequirePlanFeature } from '../common/decorator/require-plan-feature.decorator';
import { CurrentUser } from '../common/decorator/current-user.decorator';

@Controller('catalog/reviews')
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('productReviews')
export class ReviewsController extends BaseController {
  constructor(
    private readonly reviewsService: ReviewsService,
    private readonly requests: ReviewRequestsService,
  ) {
    super();
  }

  // ----------------- Review request emails -----------------
  @Get('settings')
  @SetMetadata('permissions', ['reviews.read'])
  getSettings(@CurrentUser() user: User) {
    return this.requests.getSettings(user.companyId);
  }

  @Patch('settings')
  @SetMetadata('permissions', ['reviews.moderate'])
  updateSettings(
    @CurrentUser() user: User,
    @Body() dto: UpdateReviewSettingsDto,
  ) {
    return this.requests.setRequestEmails(user.companyId, dto.requestEmails);
  }

  // ----------------- A review link for one order/appointment -----------------
  // The same link the email carries, to send by WhatsApp or text.
  @Post('requests')
  @SetMetadata('permissions', ['reviews.read'])
  createLink(@CurrentUser() user: User, @Body() dto: CreateReviewLinkDto) {
    return this.requests.linkFor(user.companyId, dto);
  }

  // ----------------- List Reviews (admin) -----------------
  @Get()
  @SetMetadata('permissions', ['reviews.read'])
  async listReviews(@CurrentUser() user: User, @Query() query: any) {
    return this.reviewsService.listReviews(user.companyId, query);
  }

  // ----------------- Tab counts (all/approved/pending) -----------------
  @Get('status-counts')
  @SetMetadata('permissions', ['reviews.read'])
  async statusCounts(@CurrentUser() user: User, @Query() query: any) {
    return this.reviewsService.statusCounts(user.companyId, query);
  }

  // ----------------- Reviews by Product (approved only) -----------------
  @Get('product/:productId')
  @SetMetadata('permissions', ['reviews.read'])
  async listReviewsByProduct(
    @CurrentUser() user: User,
    @Param('productId') productId: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.reviewsService.listReviewsByProduct(user.companyId, productId, {
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  // ----------------- Moderate / Update Review -----------------
  @Patch(':reviewId')
  @SetMetadata('permissions', ['reviews.moderate'])
  async updateReview(
    @CurrentUser() user: User,
    @Param('reviewId') reviewId: string,
    @Body() dto: UpdateReviewDto,
    @Ip() ip: string,
  ) {
    return this.reviewsService.updateReview(
      user.companyId,
      reviewId,
      dto,
      user,
      ip,
    );
  }
}
