import { FastifyReply } from 'fastify';
import { CampaignUnsubscribeService } from "../../../domains/campaigns/services/campaign-unsubscribe.service";
export declare class UnsubscribeController {
    private readonly unsubscribe;
    constructor(unsubscribe: CampaignUnsubscribeService);
    unsubscribeViaGet(token: string, reply: FastifyReply): Promise<string>;
    unsubscribeViaPost(token: string): Promise<void>;
}
