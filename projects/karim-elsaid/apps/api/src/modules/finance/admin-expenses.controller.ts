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
  CreateExpenseCategoryDto,
  CreateExpenseDto,
  ListExpensesQueryDto,
  UpdateExpenseCategoryDto,
  UpdateExpenseDto,
} from './dto/finance.dto.js';
import { ExpensesService } from './expenses.service.js';

@ApiTags('Admin expenses')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin/expenses')
export class AdminExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get('categories')
  @ApiOperation({ summary: 'List expense categories' })
  listCategories() {
    return this.expenses.listCategories();
  }

  @Post('categories')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create an expense category' })
  createCategory(@Body() dto: CreateExpenseCategoryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.expenses.createCategory(dto, user.id);
  }

  @Patch('categories/:id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update an expense category' })
  updateCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateExpenseCategoryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.expenses.updateCategory(id, dto, user.id);
  }

  @Delete('categories/:id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Soft-delete an expense category' })
  removeCategory(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.expenses.removeCategory(id, user.id);
  }

  @Get()
  @ApiOperation({ summary: 'List expenses with date, category, and text filters' })
  list(@Query() query: ListExpensesQueryDto) {
    return this.expenses.list(query);
  }

  @Post()
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Record an expense' })
  create(@Body() dto: CreateExpenseDto, @CurrentUser() user: AuthenticatedUser) {
    return this.expenses.create(dto, user.id);
  }

  @Patch(':id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update an expense' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateExpenseDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.expenses.update(id, dto, user.id);
  }

  @Delete(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Soft-delete an expense' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.expenses.remove(id, user.id);
  }
}
