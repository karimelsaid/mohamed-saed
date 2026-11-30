import { Module } from '@nestjs/common';
import { ActivityService } from './activity.service.js';
import { AdminActivityController } from './admin-activity.controller.js';

@Module({
  controllers: [AdminActivityController],
  providers: [ActivityService],
})
export class ActivityModule {}
