import { CreateSubscriberDto } from './dto/create-subscriber.dto';
import { CreateContactMessageDto } from './dto/create-contact-message.dto';
import { MailService } from "../../../domains/mail/mail.service";
export declare class MailController {
    private readonly mailService;
    constructor(mailService: MailService);
    createSubscriberPublic(companyId: string, storeId: string, dto: CreateSubscriberDto, ip: string): Promise<{
        id: string;
        createdAt: Date;
        updatedAt: Date;
        companyId: string;
        storeId: string | null;
        status: string;
        metadata: Record<string, any> | null;
        email: string;
        phone: string | null;
        source: string | null;
    }>;
    createContactMessagePublic(companyId: string, storeId: string, dto: CreateContactMessageDto, ip: string, userAgent: string): Promise<{
        id: string;
        name: string | null;
        createdAt: Date;
        updatedAt: Date;
        companyId: string;
        storeId: string | null;
        status: string;
        metadata: {
            [k: string]: any;
            ip?: string;
            userAgent?: string;
            pageUrl?: string;
            referrer?: string;
        } | null;
        email: string;
        subject: string | null;
        message: string;
        phone: string | null;
        company: string | null;
    } | {
        id: null;
        spam: boolean;
    }>;
}
