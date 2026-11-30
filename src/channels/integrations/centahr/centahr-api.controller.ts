import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  CentahrConnectService,
  type CentahrConnection,
} from 'src/domains/integration/centahr/centahr-connect.service';
import { CentahrStaffService } from 'src/domains/integration/centahr/centahr-staff.service';
import {
  CentahrIdempotencyService,
  type Answer,
} from 'src/domains/integration/centahr/centahr-idempotency.service';
import { CentahrErrorFilter } from './centahr-error.filter';
import { CentahrKeyGuard, Connection } from './centahr-key.guard';
import {
  CentahrAddStaffDto,
  CentahrChangeStaffDto,
  CentahrFiguresQueryDto,
  CentahrLinksDto,
  CentahrOffboardDto,
  CentahrTokenDto,
} from './dto/centahr.dto';

/**
 * The API CentaHR's server calls (workspace/docs/unification/
 * phase-2-api.md), under /api/integrations/centahr. Not for browsers:
 * every route but /token needs the company's connection key, and every
 * answer is plain JSON (no { status, data } wrapper). Writes replay their
 * first answer when the Idempotency-Key repeats.
 */
@Controller('integrations/centahr')
@UseFilters(CentahrErrorFilter)
export class CentahrApiController {
  constructor(
    private readonly connect: CentahrConnectService,
    private readonly staffService: CentahrStaffService,
    private readonly idempotency: CentahrIdempotencyService,
  ) {}

  /** The code from the owner's Allow, traded for a connection key. */
  @Post('token')
  @HttpCode(200)
  token(@Body() dto: CentahrTokenDto) {
    return this.connect.exchange({
      clientId: dto.client_id,
      clientSecret: dto.client_secret,
      code: dto.code,
      redirectUri: dto.redirect_uri,
    });
  }

  @Get('staff')
  @UseGuards(CentahrKeyGuard)
  staff(@Connection() conn: CentahrConnection) {
    return this.staffService.staff(conn.companyId);
  }

  @Get('stores')
  @UseGuards(CentahrKeyGuard)
  stores(@Connection() conn: CentahrConnection) {
    return this.staffService.stores(conn.companyId);
  }

  @Get('roles')
  @UseGuards(CentahrKeyGuard)
  roles(@Connection() conn: CentahrConnection) {
    return this.staffService.roles(conn.companyId);
  }

  @Get('staff/:userId/open-work')
  @UseGuards(CentahrKeyGuard)
  openWork(
    @Connection() conn: CentahrConnection,
    @Param('userId') userId: string,
  ) {
    return this.staffService.openWork(conn.companyId, userId);
  }

  @Get('figures')
  @UseGuards(CentahrKeyGuard)
  figures(
    @Connection() conn: CentahrConnection,
    @Query() query: CentahrFiguresQueryDto,
  ) {
    return this.staffService.figures(conn.companyId, query.from, query.to);
  }

  @Post('staff')
  @UseGuards(CentahrKeyGuard)
  addStaff(
    @Connection() conn: CentahrConnection,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CentahrAddStaffDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return this.write(conn, key, 'POST /staff', reply, () =>
      this.staffService.addStaff(conn, dto),
    );
  }

  @Patch('staff/:userId')
  @UseGuards(CentahrKeyGuard)
  changeStaff(
    @Connection() conn: CentahrConnection,
    @Headers('idempotency-key') key: string | undefined,
    @Param('userId') userId: string,
    @Body() dto: CentahrChangeStaffDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return this.write(conn, key, `PATCH /staff/${userId}`, reply, () =>
      this.staffService.changeStaff(conn, userId, dto),
    );
  }

  @Post('links')
  @UseGuards(CentahrKeyGuard)
  links(
    @Connection() conn: CentahrConnection,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CentahrLinksDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return this.write(conn, key, 'POST /links', reply, () =>
      this.staffService.link(conn, dto.links),
    );
  }

  @Post('staff/:userId/offboard')
  @UseGuards(CentahrKeyGuard)
  offboard(
    @Connection() conn: CentahrConnection,
    @Headers('idempotency-key') key: string | undefined,
    @Param('userId') userId: string,
    @Body() dto: CentahrOffboardDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return this.write(
      conn,
      key,
      `POST /staff/${userId}/offboard`,
      reply,
      () => this.staffService.offboard(conn, userId, dto),
    );
  }

  /** CentaHR disconnecting: this key stops working. */
  @Delete('connection')
  @UseGuards(CentahrKeyGuard)
  disconnect(@Connection() conn: CentahrConnection) {
    return this.connect.revokeConnection(conn);
  }

  /** A write, answered once per Idempotency-Key. */
  private async write(
    conn: CentahrConnection,
    key: string | undefined,
    request: string,
    reply: FastifyReply,
    work: () => Promise<unknown>,
  ) {
    const answer: Answer = await this.idempotency.run(
      conn,
      key,
      request,
      async () => ({ status: 200, body: (await work()) ?? {} }),
    );
    reply.status(answer.status);
    return answer.body;
  }
}
