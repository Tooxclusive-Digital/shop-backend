import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  AGENT_PERSONAS,
  AGENT_TONES,
  type AgentPersona,
  type AgentTone,
} from 'src/domains/agent/input/agent-settings.type';

export class SaveAgentSettingsDto {
  @IsUUID()
  storeId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  name!: string;

  @IsIn(AGENT_PERSONAS)
  persona!: AgentPersona;

  // Null goes back to the persona's preset face.
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(1000)
  avatarUrl?: string | null;

  @IsOptional()
  @IsIn(AGENT_TONES)
  tone?: AgentTone;

  // The brand voice, in the merchant's words.
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  voice?: string;

  // Null or empty lets the agent write its own greeting.
  @IsOptional()
  @IsString()
  @MaxLength(500)
  greeting?: string | null;

  // "the team", "my boss", "the owner" or a name.
  @IsOptional()
  @IsString()
  @MaxLength(40)
  ownerReference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  knowledge?: string;

  // Null is no daily limit.
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  dailyCreditLimit?: number | null;
}
