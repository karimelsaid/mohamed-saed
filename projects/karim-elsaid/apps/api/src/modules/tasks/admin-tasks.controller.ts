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
  CreateTaskDto,
  ListTasksQueryDto,
  TaskBoardQueryDto,
  UpdateTaskDto,
} from './dto/tasks.dto.js';
import { TasksService } from './tasks.service.js';

@ApiTags('Admin tasks')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin/tasks')
export class AdminTasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @ApiOperation({ summary: 'List tasks with filters and pagination' })
  list(@Query() query: ListTasksQueryDto) {
    return this.tasks.list(query);
  }

  @Get('board')
  @ApiOperation({ summary: 'Task board grouped by status with live metrics' })
  board(@Query() query: TaskBoardQueryDto) {
    return this.tasks.board(query);
  }

  @Get('metrics')
  @ApiOperation({ summary: 'Open, due-today, overdue, and completed counters' })
  metrics() {
    return this.tasks.metrics();
  }

  @Get('reminders')
  @ApiOperation({ summary: 'Tasks whose in-app reminder is due' })
  reminders() {
    return this.tasks.reminders();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Read a task with its audit timeline' })
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.tasks.getById(id);
  }

  @Post()
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create a task' })
  create(@Body() dto: CreateTaskDto, @CurrentUser() user: AuthenticatedUser) {
    return this.tasks.create(dto, user.id);
  }

  @Patch(':id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update a task or move it between board columns' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTaskDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.tasks.update(id, dto, user.id);
  }

  @Delete(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Soft-delete a task' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.tasks.remove(id, user.id);
  }
}
