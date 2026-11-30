import { Type } from 'class-transformer';
import {
  IsEnum,
  IsISO8601,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { LeadSource, LeadStatus } from '../../../generated/prisma/enums.js';

export const LEAD_FOLLOW_UP_FILTERS = ['overdue', 'today', 'upcoming', 'none'] as const;
export type LeadFollowUpFilter = (typeof LEAD_FOLLOW_UP_FILTERS)[number];

export const LEAD_ASSIGNMENT_FILTERS = ['assigned', 'unassigned'] as const;
export type LeadAssignmentFilter = (typeof LEAD_ASSIGNMENT_FILTERS)[number];

export class ListLeadsQueryDto {
  @IsOptional()
  @IsEnum(LeadStatus)
  status?: LeadStatus;

  @IsOptional()
  @IsEnum(LeadSource)
  source?: LeadSource;

  @IsOptional()
  @IsUUID()
  assignedToId?: string;

  @IsOptional()
  @IsIn(LEAD_ASSIGNMENT_FILTERS)
  assignment?: LeadAssignmentFilter;

  @IsOptional()
  @IsIn(LEAD_FOLLOW_UP_FILTERS)
  followUp?: LeadFollowUpFilter;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class BoardQueryDto {
  @IsOptional()
  @IsEnum(LeadSource)
  source?: LeadSource;

  @IsOptional()
  @IsUUID()
  assignedToId?: string;

  @IsOptional()
  @IsIn(LEAD_ASSIGNMENT_FILTERS)
  assignment?: LeadAssignmentFilter;

  @IsOptional()
  @IsIn(LEAD_FOLLOW_UP_FILTERS)
  followUp?: LeadFollowUpFilter;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class UpdateLeadDto {
  @IsOptional()
  @IsEnum(LeadStatus)
  status?: LeadStatus;

  @IsOptional()
  @IsEnum(LeadSource)
  source?: LeadSource;

  /** `null` clears the assignee. */
  @IsOptional()
  @IsUUID()
  assignedToId?: string | null;

  /** ISO-8601 timestamp. `null` clears the follow-up date. */
  @IsOptional()
  @IsISO8601()
  followUpAt?: string | null;
}

export class UpdateLeadStatusDto {
  @IsEnum(LeadStatus)
  status!: LeadStatus;
}

export class CreateLeadNoteDto {
  @IsString()
  @Length(1, 5_000)
  body!: string;
}

export class ConvertLeadDto {
  /**
   * When a client with the lead's email already exists the API answers 409 with
   * that candidate. Sending its id here merges the lead into the existing client.
   */
  @IsOptional()
  @IsUUID()
  mergeIntoClientId?: string;
}
