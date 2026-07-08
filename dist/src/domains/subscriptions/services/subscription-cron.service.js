"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var SubscriptionCronService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.SubscriptionCronService = void 0;
const common_1 = require("@nestjs/common");
const schedule_1 = require("@nestjs/schedule");
const common_2 = require("@nestjs/common");
const drizzle_module_1 = require("../../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../../infrastructure/drizzle/schema");
const drizzle_orm_1 = require("drizzle-orm");
const company_subscriptions_service_1 = require("./company-subscriptions.service");
const subscription_notification_service_1 = require("../../notification/services/subscription-notification.service");
const date_fns_1 = require("date-fns");
const CRON_ENABLED = process.env.NODE_ENV === 'production';
let SubscriptionCronService = SubscriptionCronService_1 = class SubscriptionCronService {
    constructor(db, subscriptions, notifications) {
        this.db = db;
        this.subscriptions = subscriptions;
        this.notifications = notifications;
        this.logger = new common_1.Logger(SubscriptionCronService_1.name);
    }
    async processExpiredSubscriptions() {
        const now = new Date();
        this.logger.log('[SubscriptionCron] Checking expired subscriptions...');
        const justExpired = await this.db
            .select({
            companyId: schema_1.companySubscriptions.companyId,
            billingCycle: schema_1.companySubscriptions.billingCycle,
            planName: schema_1.subscriptionPlans.name,
            monthlyPriceNGN: schema_1.subscriptionPlans.monthlyPriceNGN,
            annualPriceNGN: schema_1.subscriptionPlans.annualPriceNGN,
        })
            .from(schema_1.companySubscriptions)
            .innerJoin(schema_1.subscriptionPlans, (0, drizzle_orm_1.eq)(schema_1.companySubscriptions.planId, schema_1.subscriptionPlans.id))
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.companySubscriptions.status, 'active'), (0, drizzle_orm_1.sql) `${schema_1.companySubscriptions.currentPeriodEnd}::date = (now() - interval '1 day')::date`))
            .execute();
        for (const row of justExpired) {
            try {
                const recipients = await this.getBillingRecipients(row.companyId);
                if (!recipients.length)
                    continue;
                const amountNGN = row.billingCycle === 'annual'
                    ? row.annualPriceNGN
                    : row.monthlyPriceNGN;
                const period = (0, date_fns_1.format)(now, 'MMMM yyyy');
                for (const recipient of recipients) {
                    await this.notifications.sendSubscriptionInvoice({
                        email: recipient.email,
                        ownerName: `${recipient.firstName} ${recipient.lastName}`.trim(),
                        companyName: recipient.companyName,
                        planName: row.planName,
                        amountNGN,
                        period,
                        daysUntilExpiry: 10,
                    });
                }
                this.logger.log(`[SubscriptionCron] Invoice sent to ${recipients.length} recipient(s): ${row.companyId}`);
            }
            catch (err) {
                this.logger.error(`[SubscriptionCron] Failed to send invoice for ${row.companyId}: ${err?.message}`);
            }
        }
        const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
        const overdueActive = await this.db
            .select({ companyId: schema_1.companySubscriptions.companyId })
            .from(schema_1.companySubscriptions)
            .innerJoin(schema_1.subscriptionPlans, (0, drizzle_orm_1.eq)(schema_1.companySubscriptions.planId, schema_1.subscriptionPlans.id))
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.companySubscriptions.status, 'active'), (0, drizzle_orm_1.lte)(schema_1.companySubscriptions.currentPeriodEnd, threeDaysAgo)))
            .execute();
        for (const { companyId } of overdueActive) {
            await this.subscriptions.markPastDue(companyId);
            this.logger.log(`[SubscriptionCron] Active → past_due: ${companyId}`);
        }
        const expiredTrials = await this.db
            .select({ companyId: schema_1.companySubscriptions.companyId })
            .from(schema_1.companySubscriptions)
            .innerJoin(schema_1.subscriptionPlans, (0, drizzle_orm_1.eq)(schema_1.companySubscriptions.planId, schema_1.subscriptionPlans.id))
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.companySubscriptions.status, 'trialing'), (0, drizzle_orm_1.lte)(schema_1.companySubscriptions.trialEndsAt, now), (0, drizzle_orm_1.ne)(schema_1.subscriptionPlans.name, 'Custom')))
            .execute();
        for (const { companyId } of expiredTrials) {
            await this.subscriptions.markExpired(companyId);
            this.logger.log(`[SubscriptionCron] Trial expired: ${companyId}`);
        }
        const nineDaysAgo = new Date(now.getTime() - 9 * 24 * 60 * 60 * 1000);
        const expiredPastDue = await this.db
            .select({ companyId: schema_1.companySubscriptions.companyId })
            .from(schema_1.companySubscriptions)
            .innerJoin(schema_1.subscriptionPlans, (0, drizzle_orm_1.eq)(schema_1.companySubscriptions.planId, schema_1.subscriptionPlans.id))
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.companySubscriptions.status, 'past_due'), (0, drizzle_orm_1.lte)(schema_1.companySubscriptions.currentPeriodEnd, nineDaysAgo)))
            .execute();
        for (const { companyId } of expiredPastDue) {
            await this.subscriptions.markExpired(companyId);
            this.logger.log(`[SubscriptionCron] Past due expired: ${companyId}`);
        }
        this.logger.log(`[SubscriptionCron] Done — ${overdueActive.length} active→past_due, ${expiredTrials.length} trials expired, ${expiredPastDue.length} past_due expired`);
    }
    async sendSubscriptionReminders() {
        const now = new Date();
        this.logger.log('[SubscriptionCron] Sending subscription reminders...');
        let trialRemindersSent = 0;
        let pastDueRemindersSent = 0;
        const reminderDays = [7, 3, 1];
        for (const days of reminderDays) {
            const windowStart = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
            windowStart.setHours(0, 0, 0, 0);
            const windowEnd = new Date(windowStart);
            windowEnd.setHours(23, 59, 59, 999);
            const trialRows = await this.db
                .select({
                companyId: schema_1.companySubscriptions.companyId,
                trialEndsAt: schema_1.companySubscriptions.trialEndsAt,
                planName: schema_1.subscriptionPlans.name,
            })
                .from(schema_1.companySubscriptions)
                .innerJoin(schema_1.subscriptionPlans, (0, drizzle_orm_1.eq)(schema_1.companySubscriptions.planId, schema_1.subscriptionPlans.id))
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.companySubscriptions.status, 'trialing'), (0, drizzle_orm_1.gte)(schema_1.companySubscriptions.trialEndsAt, windowStart), (0, drizzle_orm_1.lte)(schema_1.companySubscriptions.trialEndsAt, windowEnd), (0, drizzle_orm_1.ne)(schema_1.subscriptionPlans.name, 'Custom')))
                .execute();
            for (const row of trialRows) {
                const recipients = await this.getBillingRecipients(row.companyId);
                if (!recipients.length)
                    continue;
                for (const recipient of recipients) {
                    await this.notifications.sendTrialEnding({
                        email: recipient.email,
                        ownerName: `${recipient.firstName} ${recipient.lastName}`.trim(),
                        companyName: recipient.companyName,
                        daysLeft: days,
                        trialEndsAt: new Date(row.trialEndsAt),
                    });
                }
                trialRemindersSent += recipients.length;
                this.logger.log(`[SubscriptionCron] Trial reminder sent to ${recipients.length} recipient(s) — ${days} days left`);
            }
        }
        const pastDueReminderDays = [3, 5, 7, 9];
        for (const daysSince of pastDueReminderDays) {
            const windowStart = new Date(now.getTime() - daysSince * 24 * 60 * 60 * 1000);
            windowStart.setHours(0, 0, 0, 0);
            const windowEnd = new Date(windowStart);
            windowEnd.setHours(23, 59, 59, 999);
            const pastDueRows = await this.db
                .select({
                companyId: schema_1.companySubscriptions.companyId,
                currentPeriodEnd: schema_1.companySubscriptions.currentPeriodEnd,
                planName: schema_1.subscriptionPlans.name,
            })
                .from(schema_1.companySubscriptions)
                .innerJoin(schema_1.subscriptionPlans, (0, drizzle_orm_1.eq)(schema_1.companySubscriptions.planId, schema_1.subscriptionPlans.id))
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.companySubscriptions.status, 'past_due'), (0, drizzle_orm_1.gte)(schema_1.companySubscriptions.currentPeriodEnd, windowStart), (0, drizzle_orm_1.lte)(schema_1.companySubscriptions.currentPeriodEnd, windowEnd)))
                .execute();
            for (const row of pastDueRows) {
                const recipients = await this.getBillingRecipients(row.companyId);
                if (!recipients.length)
                    continue;
                const daysUntilExpiry = 10 - daysSince;
                for (const recipient of recipients) {
                    await this.notifications.sendPastDue({
                        email: recipient.email,
                        ownerName: `${recipient.firstName} ${recipient.lastName}`.trim(),
                        companyName: recipient.companyName,
                        planName: row.planName,
                        daysUntilExpiry,
                    });
                }
                pastDueRemindersSent += recipients.length;
                this.logger.log(`[SubscriptionCron] Past due reminder sent to ${recipients.length} recipient(s) — ${daysUntilExpiry} days until expiry`);
            }
        }
        this.logger.log(`[SubscriptionCron] Reminders sent — ${trialRemindersSent} trial + ${pastDueRemindersSent} past_due`);
    }
    async getBillingRecipients(companyId) {
        return this.db
            .select({
            email: schema_1.users.email,
            firstName: schema_1.users.firstName,
            lastName: schema_1.users.lastName,
            companyName: schema_1.companies.name,
        })
            .from(schema_1.users)
            .innerJoin(schema_1.companies, (0, drizzle_orm_1.eq)(schema_1.users.companyId, schema_1.companies.id))
            .innerJoin(schema_1.companyRoles, (0, drizzle_orm_1.eq)(schema_1.users.companyRoleId, schema_1.companyRoles.id))
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.users.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.companyRoles.name, 'owner')))
            .execute();
    }
};
exports.SubscriptionCronService = SubscriptionCronService;
__decorate([
    (0, schedule_1.Cron)('0 9 * * *', { disabled: !CRON_ENABLED }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], SubscriptionCronService.prototype, "processExpiredSubscriptions", null);
__decorate([
    (0, schedule_1.Cron)('0 9 * * *', { disabled: !CRON_ENABLED }),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], SubscriptionCronService.prototype, "sendSubscriptionReminders", null);
exports.SubscriptionCronService = SubscriptionCronService = SubscriptionCronService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_2.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object, company_subscriptions_service_1.CompanySubscriptionsService,
        subscription_notification_service_1.SubscriptionNotificationService])
], SubscriptionCronService);
//# sourceMappingURL=subscription-cron.service.js.map