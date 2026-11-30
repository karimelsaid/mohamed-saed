import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AcceptProposalDto } from './dto/proposal.dto.js';
import { ProposalsService } from './proposals.service.js';

@ApiTags('Public proposals')
@Controller('public/proposals')
export class PublicProposalsController {
  constructor(private readonly proposals: ProposalsService) {}

  @Get(':token')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Read a shared proposal by its opaque public token' })
  view(@Param('token') token: string) {
    return this.proposals.viewPublic(token);
  }

  @Post(':token/accept')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Accept a shared proposal' })
  accept(@Param('token') token: string, @Body() dto: AcceptProposalDto, @Req() request: Request) {
    return this.proposals.acceptPublic(token, dto, {
      ipAddress: request.ip ?? request.socket.remoteAddress,
    });
  }
}
