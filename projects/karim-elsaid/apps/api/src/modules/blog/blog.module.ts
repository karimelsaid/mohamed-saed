import { Module } from '@nestjs/common';
import { AdminArticlesController } from './admin-articles.controller.js';
import { AdminTaxonomyController } from './admin-taxonomy.controller.js';
import { BlogService } from './blog.service.js';
import { PublicBlogController } from './public-blog.controller.js';
import { TaxonomyService } from './taxonomy.service.js';

@Module({
  controllers: [AdminArticlesController, AdminTaxonomyController, PublicBlogController],
  providers: [BlogService, TaxonomyService],
  exports: [BlogService],
})
export class BlogModule {}
