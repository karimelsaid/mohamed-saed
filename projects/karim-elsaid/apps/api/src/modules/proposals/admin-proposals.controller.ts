import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import {
  CreateProposalDto,
  ListProposalsQueryDto,
  SendProposalDto,
  UpdateProposalDto,
} from './dto/proposal.dto.js';
import { ProposalsService } from './proposals.service.js';

@ApiTags('Admin proposals')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin/proposals')
export class AdminProposalsController {
  constructor(private readonly proposals: ProposalsService) {}

  @Get()
  @ApiOperation({ summary: 'List proposals with filtering and pagination' })
  list(@Query() query: ListProposalsQueryDto) {
    return this.proposals.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Read a proposal with items and activity timeline' })
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.proposals.getById(id);
  }

  @Post()
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create a draft proposal; totals are computed server-side' })
  create(@Body() dto: CreateProposalDto, @CurrentUser() user: AuthenticatedUser) {
    return this.proposals.create(dto, user.id);
  }

  @Patch(':id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Edit a draft proposal and recompute totals' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProposalDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.proposals.update(id, dto, user.id);
  }

  @Post(':id/send')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Mark a proposal as sent and rotate its public link' })
  send(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendProposalDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.proposals.send(id, dto, user.id);
  }

  @Post(':id/reject')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Mark a sent proposal as rejected' })
  reject(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.proposals.reject(id, user.id);
  }

  @Post(':id/convert')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create a delivery project from an accepted proposal' })
  convert(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.proposals.convert(id, user.id);
  }

  @Delete(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Soft-delete a proposal' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.proposals.remove(id, user.id);
  }
}
