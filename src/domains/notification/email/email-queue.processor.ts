import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { EmployeeInvitationService } from './services/employee-invitation.service';
import { ContactNotificationService } from './services/contact-notification.service';
import { OnboardingDripService } from './services/onboarding-drip.service';
import { OnboardingDripPayload } from '../input/onboarding-drip.type';

@Processor('emailQueue')
export class EmailQueueProcessor extends WorkerHost {
  constructor(
    private readonly employeeInvitationService: EmployeeInvitationService,
    private readonly contactNotificationService: ContactNotificationService,
    private readonly onboardingDrip: OnboardingDripService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    try {
      switch (job.name) {
        case 'sendPasswordResetEmail':
          await this.handleEmployeeInvitationEmail(job.data);
          break;
        case 'sendContactNotification':
          console.log('Processing contact notification email job');
          await this.contactNotificationService.sendContactNotification(
            job.data,
          );
          break;

        case 'onboardingDrip':
          await this.onboardingDrip.sendStep(job.data as OnboardingDripPayload);
          break;

        default:
          console.warn(`⚠️ Unhandled email job: ${job.name}`);
      }
    } catch (error) {
      console.error(`❌ Failed to process email job (${job.name}):`, error);
      throw error;
    }
  }

  private async handleEmployeeInvitationEmail(data: any) {
    const { email, name, companyName, role, resetLink } = data;
    await this.employeeInvitationService.sendInvitationEmail(
      email,
      name,
      companyName,
      role,
      resetLink,
    );
  }
}
