import {
  Body,
  Controller,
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
  BoardQueryDto,
  ConvertLeadDto,
  CreateLeadNoteDto,
  ListLeadsQueryDto,
  UpdateLeadDto,
  UpdateLeadStatusDto,
} from './dto/lead-admin.dto.js';
import { LeadsService } from './leads.service.js';

@ApiTags('Admin leads')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin/leads')
export class AdminLeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Get()
  @ApiOperation({ summary: 'List leads with filtering and pagination' })
  list(@Query() query: ListLeadsQueryDto) {
    return this.leads.list(query);
  }

  @Get('metrics')
  @ApiOperation({ summary: 'Pipeline metrics, conversion rate, and follow-up workload' })
  metrics() {
    return this.leads.metrics();
  }

  @Get('board')
  @ApiOperation({ summary: 'Leads grouped into pipeline columns' })
  board(@Query() query: BoardQueryDto) {
    return this.leads.board(query);
  }

  @Get('assignees')
  @ApiOperation({ summary: 'Active team members that can own a lead' })
  assignees() {
    return this.leads.listAssignees();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Read a lead with notes and its activity timeline' })
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.leads.getById(id);
  }

  @Patch(':id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update status, source, assignee, or follow-up date' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLeadDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.leads.update(id, dto, user.id);
  }

  @Patch(':id/status')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update the lead pipeline status' })
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLeadStatusDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.leads.updateStatus(id, dto, user.id);
  }

  @Post(':id/notes')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Add an internal note to a lead' })
  addNote(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateLeadNoteDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.leads.addNote(id, dto, user.id);
  }

  @Post(':id/convert')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Convert a lead into a client, or merge it into an existing client' })
  convert(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConvertLeadDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.leads.convert(id, dto, user.id);
  }
}
