import { Module } from '@nestjs/common';
import { AdminLeadsController } from './admin-leads.controller.js';
import { LeadsService } from './leads.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PublicLeadsController } from './public-leads.controller.js';

@Module({
  imports: [NotificationsModule],
  controllers: [PublicLeadsController, AdminLeadsController],
  providers: [LeadsService],
})
export class LeadsModule {}
