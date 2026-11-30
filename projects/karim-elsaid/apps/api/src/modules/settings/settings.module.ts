import { Module } from '@nestjs/common';
import { AdminSettingsController } from './admin-settings.controller.js';
import { PublicSettingsController } from './public-settings.controller.js';
import { SettingsService } from './settings.service.js';

@Module({
  controllers: [AdminSettingsController, PublicSettingsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
