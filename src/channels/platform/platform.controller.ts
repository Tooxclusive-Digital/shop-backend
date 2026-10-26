import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { PlatformPostsService } from 'src/domains/platform/services/platform-posts.service';
import { PlatformAuthService } from 'src/domains/platform/services/platform-auth.service';
import { PlatformUploadsService } from 'src/domains/platform/services/platform-uploads.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import {
  CreatePlatformPostDto,
  UpdatePlatformPostDto,
} from './dto/platform-post.dto';
import { VerifyCredentialsDto } from './dto/verify-credentials.dto';
import { UploadUrlDto } from './dto/upload-url.dto';
import { CreateAnnouncementDto } from './dto/create-announcement.dto';
import { AnnouncementsService } from 'src/domains/platform/services/announcements.service';

/**
 * Platform-operator endpoints, called server-to-server by landing-app. Every
 * route here acts above the tenant boundary, so it is guarded by a shared
 * secret rather than by any merchant credential — see PlatformAdminGuard.
 *
 * Public reads of the same content stay on the unauthenticated `content`
 * channel, which the mobile app and public blog use.
 */
@Controller('platform')
@UseGuards(PlatformAdminGuard)
export class PlatformController extends BaseController {
  constructor(
    private readonly posts: PlatformPostsService,
    private readonly auth: PlatformAuthService,
    private readonly uploads: PlatformUploadsService,
    private readonly announcements: AnnouncementsService,
  ) {
    super();
  }

  // --- Auth -------------------------------------------------------------

  /**
   * Credential check for landing-app's next-auth `authorize()`. Session
   * issuing stays there; this only answers "are these credentials valid".
   *
   * Throttled hard: this is a password-checking endpoint, and the shared
   * secret alone would otherwise make it a free brute-force oracle for
   * anyone who obtained it.
   */
  @Post('auth/verify')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async verifyCredentials(@Body() dto: VerifyCredentialsDto) {
    const user = await this.auth.verifyCredentials(dto.email, dto.password);
    if (!user) throw new UnauthorizedException('Invalid credentials');
    return user;
  }

  // --- Posts ------------------------------------------------------------

  @Get('posts')
  listPosts() {
    return this.posts.list();
  }

  /** "Was this helpful?" totals per help article, for the posts list. */
  @Get('posts/feedback')
  postFeedback() {
    return this.posts.feedbackTotals();
  }

  @Get('posts/:id')
  getPost(@Param('id', ParseUUIDPipe) id: string) {
    return this.posts.getById(id);
  }

  @Post('posts')
  createPost(@Body() dto: CreatePlatformPostDto) {
    return this.posts.create(dto);
  }

  @Patch('posts/:id')
  updatePost(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePlatformPostDto,
  ) {
    return this.posts.update(id, dto);
  }

  @Delete('posts/:id')
  deletePost(@Param('id', ParseUUIDPipe) id: string) {
    return this.posts.delete(id);
  }

  // --- Announcements ----------------------------------------------------

  @Get('announcements')
  listAnnouncements() {
    return this.announcements.list();
  }

  /**
   * How many devices a send would currently reach. The admin UI shows this
   * before sending, because the send cannot be undone.
   */
  @Get('announcements/recipient-count')
  recipientCount() {
    return this.announcements.recipientCount();
  }

  /**
   * Sends immediately to every merchant. There is no scheduling, targeting
   * or unsend — throttled hard because a mistake here reaches every
   * merchant's phone and cannot be taken back.
   */
  @Post('announcements')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  sendAnnouncement(@Body() dto: CreateAnnouncementDto) {
    return this.announcements.send(dto);
  }

  // --- Uploads ----------------------------------------------------------

  @Post('uploads/url')
  createUploadUrl(@Body() dto: UploadUrlDto) {
    return this.uploads.createUploadUrl(dto);
  }
}
