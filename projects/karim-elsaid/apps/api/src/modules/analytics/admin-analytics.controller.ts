import { Controller, Get, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { toCsv } from '../../common/utils/csv.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { AnalyticsService } from './analytics.service.js';
import { AnalyticsRangeQueryDto } from './dto/analytics.dto.js';

@ApiTags('Admin analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin/analytics')
export class AdminAnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get()
  @ApiOperation({ summary: 'Cross-module metrics and a daily series for a date range' })
  summary(@Query() query: AnalyticsRangeQueryDto) {
    return this.analytics.summary(query.from, query.to);
  }

  @Get('export')
  @ApiOperation({ summary: 'Download the analytics summary as CSV' })
  async export(@Query() query: AnalyticsRangeQueryDto): Promise<StreamableFile> {
    const { rows } = await this.analytics.exportCsv(query.from, query.to);
    const date = new Date().toISOString().slice(0, 10);

    return new StreamableFile(Buffer.from(`\uFEFF${toCsv(rows)}`, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="analytics-${date}.csv"`,
    });
  }
}
