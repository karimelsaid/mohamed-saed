import { Body, Controller, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CreateLeadDto } from './dto/create-lead.dto.js';
import { LeadRequestContext, LeadsService } from './leads.service.js';

@ApiTags('Public leads')
@Controller('public/project-requests')
export class PublicLeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Post()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Submit a project request (creates a lead)' })
  create(@Body() dto: CreateLeadDto, @Req() request: Request) {
    const context: LeadRequestContext = {
      ipAddress: request.ip ?? request.socket.remoteAddress,
      userAgent: request.headers['user-agent'],
    };

    return this.leads.create(dto, context);
  }
}
