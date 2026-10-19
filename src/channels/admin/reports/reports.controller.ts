import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { User } from 'src/domains/iam/types/user.type';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PlanGuard } from '../common/guards/plan.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { RequirePlanFeature } from '../common/decorator/require-plan-feature.decorator';
import { ReportRunnerService } from 'src/domains/reports/services/report-runner.service';
import {
  canRunReport,
  REPORT_REGISTRY,
  reportsFor,
} from 'src/domains/reports/report-registry';
import { REPORT_DATE_PRESETS } from 'src/domains/reports/report-date-range';
import { RunReportDto } from './dto/run-report.dto';
import { ReportQueryDto } from './dto/report-query.dto';

/**
 * Gated on `revenueReports` (Pro and above) — a key that already existed
 * in the plan map for exactly this and had never been wired up.
 *
 * The catalogue endpoint deliberately overrides this to be ungated: the
 * UI needs the list to render the page at all, and showing a merchant
 * what a higher plan unlocks is better than an empty screen with no
 * explanation of why.
 */
@Controller('reports')
// Guards declared once at class level, matching the analytics
// controllers. PlanGuard was missing entirely before, so
// @RequirePlanFeature was inert and the request never authenticated.
@UseGuards(JwtAuthGuard, PlanGuard)
@RequirePlanFeature('revenueReports')
export class ReportsController extends BaseController {
  constructor(private readonly runner: ReportRunnerService) {
    super();
  }

  /**
   * The report catalogue, for the UI's sidebar.
   *
   * Served from the registry rather than hardcoded in the frontend, so a
   * report added here appears in the UI without a matching frontend
   * release — and the two can never disagree about what exists.
   */
  @Get()
  // Overridden to analyticsBasic (Free) so the page can render on any
  // plan and show what Pro unlocks. Running a report is still Pro-gated,
  // so this exposes only titles and descriptions.
  @RequirePlanFeature('analyticsBasic')
  list(@CurrentUser() user: User) {
    // Only the reports this person may run: a role with one side of the
    // catalogue (reports.finance or reports.inventory) sees that side.
    const reports = reportsFor(user.permissions);
    if (!reports.length) {
      throw new ForbiddenException("You don't have access to reports.");
    }
    return { reports, datePresets: REPORT_DATE_PRESETS };
  }

  /**
   * The rows for one report, rendered on screen.
   *
   * Run and export are deliberately separate: a report is read first and
   * downloaded second. This returns the table; /export returns the file
   * built from the same data, so the two always agree.
   */
  @Get(':reportKey/data')
  async data(
    @CurrentUser() user: User,
    @Param('reportKey') reportKey: string,
    @Query() query: ReportQueryDto,
  ) {
    this.assertCanRun(user, reportKey);
    return this.runner.data({
      companyId: user.companyId,
      reportKey,
      from: query.from,
      to: query.to,
      storeId: query.storeId,
      customerId: query.customerId,
      locationId: query.locationId,
    });
  }

  /**
   * The same report as a file.
   *
   * GET with query params rather than POST, matching the other export
   * endpoints in the admin so the shared ExportMenu can drive it.
   */
  @Get(':reportKey/export')
  async exportReport(
    @CurrentUser() user: User,
    @Param('reportKey') reportKey: string,
    @Query() query: ReportQueryDto,
  ) {
    this.assertCanRun(user, reportKey);
    return this.runner.run({
      companyId: user.companyId,
      reportKey,
      from: query.from,
      to: query.to,
      format: query.format,
      storeId: query.storeId,
      customerId: query.customerId,
      locationId: query.locationId,
    });
  }

  /**
   * Generate a report and return a download URL.
   *
   * Synchronous: these cover a merchant's own data over a bounded period,
   * which is seconds of work, and someone pressing "Run report" wants a
   * file rather than a job id to poll.
   */
  @Post('run')
  async run(@CurrentUser() user: User, @Body() dto: RunReportDto) {
    this.assertCanRun(user, dto.reportKey);
    return this.runner.run({
      companyId: user.companyId,
      reportKey: dto.reportKey,
      preset: dto.preset,
      from: dto.from,
      to: dto.to,
      format: dto.format,
      storeId: dto.storeId,
      customerId: dto.customerId,
      locationId: dto.locationId,
    });
  }

  /**
   * Checked per report rather than with a route permission: which key
   * opens a report depends on its group, and `reports.read` opens all.
   * An unknown key is left to the runner, which says it doesn't exist.
   */
  private assertCanRun(user: User, reportKey: string) {
    const report = REPORT_REGISTRY.find((r) => r.key === reportKey);
    if (report && !canRunReport(user.permissions, report)) {
      throw new ForbiddenException("You don't have access to this report.");
    }
  }
}
