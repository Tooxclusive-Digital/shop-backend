import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { db } from "../../../infrastructure/drizzle/types/drizzle";
export declare class CampaignUnsubscribeService {
    private readonly db;
    private readonly jwtService;
    private readonly configService;
    constructor(db: db, jwtService: JwtService, configService: ConfigService);
    generateToken(companyId: string, email: string): string;
    buildUnsubscribeUrl(companyId: string, email: string): string;
    private verifyToken;
    unsubscribeByToken(token: string): Promise<{
        email: string;
    }>;
}
