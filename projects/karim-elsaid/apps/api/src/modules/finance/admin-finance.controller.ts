import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { FinanceMonthlyQueryDto, FinanceRangeQueryDto } from './dto/finance.dto.js';
import { FinanceReportsService } from './finance-reports.service.js';

@ApiTags('Admin finance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin/finance')
export class AdminFinanceController {
  constructor(private readonly reports: FinanceReportsService) {}

  @Get('summary')
  @ApiOperation({ summary: 'Collected, outstanding, overdue, expenses, and net for a period' })
  summary(@Query() query: FinanceRangeQueryDto) {
    return this.reports.summary(query.from, query.to);
  }

  @Get('monthly')
  @ApiOperation({ summary: 'Monthly collected revenue and expenses for a year' })
  monthly(@Query() query: FinanceMonthlyQueryDto) {
    return this.reports.monthly(query.year);
  }
}
