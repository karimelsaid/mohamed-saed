import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module.js';
import { AdminAnalyticsController } from './admin-analytics.controller.js';
import { AnalyticsService } from './analytics.service.js';

@Module({
  imports: [FinanceModule],
  controllers: [AdminAnalyticsController],
  providers: [AnalyticsService],
})
export class AnalyticsModule {}
