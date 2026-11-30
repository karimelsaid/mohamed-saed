import { Module } from '@nestjs/common';
import { AdminProposalsController } from './admin-proposals.controller.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ProposalsService } from './proposals.service.js';
import { PublicProposalsController } from './public-proposals.controller.js';

@Module({
  imports: [NotificationsModule],
  controllers: [PublicProposalsController, AdminProposalsController],
  providers: [ProposalsService],
  exports: [ProposalsService],
})
export class ProposalsModule {}
