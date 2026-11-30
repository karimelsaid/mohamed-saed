import { Module } from '@nestjs/common';
import { AdminMediaController, PublicMediaController } from './media.controllers.js';
import { MediaService } from './media.service.js';

@Module({
  controllers: [AdminMediaController, PublicMediaController],
  providers: [MediaService],
})
export class MediaModule {}
