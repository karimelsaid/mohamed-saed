import { Controller, Get, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { ActivityService } from './activity.service.js';
import { ListActivityQueryDto } from './dto/activity.dto.js';

@ApiTags('Admin activity')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin/activity')
export class AdminActivityController {
  constructor(private readonly activity: ActivityService) {}

  @Get()
  @ApiOperation({ summary: 'Paginated audit trail with filters and facets' })
  list(@Query() query: ListActivityQueryDto) {
    return this.activity.list(query);
  }

  @Get('export')
  @ApiOperation({ summary: 'Download the filtered audit trail as CSV' })
  async export(@Query() query: ListActivityQueryDto): Promise<StreamableFile> {
    const { csv } = await this.activity.exportCsv(query);
    const date = new Date().toISOString().slice(0, 10);

    return new StreamableFile(Buffer.from(`\uFEFF${csv}`, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="activity-${date}.csv"`,
    });
  }
}
