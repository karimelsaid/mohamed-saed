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
import { DeliveryService } from './delivery.service.js';
import {
  CreateMilestoneDto,
  CreateProjectFileDto,
  ListDeliveryProjectsQueryDto,
  UpdateDeliveryProjectDto,
  UpdateMilestoneDto,
} from './dto/delivery.dto.js';

@ApiTags('Admin delivery projects')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin/delivery-projects')
export class AdminDeliveryController {
  constructor(private readonly delivery: DeliveryService) {}

  @Get()
  @ApiOperation({ summary: 'List delivery projects with filtering and pagination' })
  list(@Query() query: ListDeliveryProjectsQueryDto) {
    return this.delivery.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Read a delivery project with milestones, files, and timeline' })
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.delivery.getById(id);
  }

  @Patch(':id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update a delivery project' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDeliveryProjectDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delivery.update(id, dto, user.id);
  }

  @Delete(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Archive a delivery project' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.delivery.remove(id, user.id);
  }

  @Post(':id/milestones')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Add a milestone' })
  addMilestone(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateMilestoneDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delivery.addMilestone(id, dto, user.id);
  }

  @Patch(':id/milestones/:milestoneId')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update a milestone' })
  updateMilestone(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('milestoneId', ParseUUIDPipe) milestoneId: string,
    @Body() dto: UpdateMilestoneDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delivery.updateMilestone(id, milestoneId, dto, user.id);
  }

  @Delete(':id/milestones/:milestoneId')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Remove a milestone' })
  removeMilestone(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('milestoneId', ParseUUIDPipe) milestoneId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delivery.removeMilestone(id, milestoneId, user.id);
  }

  @Post(':id/files')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Attach a link to a delivery project' })
  addFile(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateProjectFileDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delivery.addFile(id, dto, user.id);
  }

  @Delete(':id/files/:fileId')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Remove a project file link' })
  removeFile(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.delivery.removeFile(id, fileId, user.id);
  }
}
