import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SettingsService } from './settings.service.js';

@ApiTags('Public settings')
@Controller('public/settings')
export class PublicSettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Site-wide SEO defaults used as metadata fallbacks' })
  get() {
    return this.settings.publicSeo();
  }
}
