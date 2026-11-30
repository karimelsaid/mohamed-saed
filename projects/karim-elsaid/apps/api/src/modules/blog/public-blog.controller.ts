import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { BlogService } from './blog.service.js';
import { ListPublicArticlesQueryDto } from './dto/public-blog.dto.js';

@ApiTags('Public blog')
@Controller('public')
export class PublicBlogController {
  constructor(private readonly blog: BlogService) {}

  @Get('articles')
  @ApiOperation({ summary: 'List published articles' })
  list(@Query() query: ListPublicArticlesQueryDto) {
    return this.blog.listPublic(query);
  }

  @Get('articles/preview/:token')
  @ApiOperation({ summary: 'Read a draft through a preview token' })
  preview(@Param('token') token: string) {
    return this.blog.getPublicPreview(token);
  }

  @Get('articles/:slug')
  @ApiOperation({ summary: 'Read a published article by slug' })
  get(@Param('slug') slug: string) {
    return this.blog.getPublicBySlug(slug);
  }

  @Get('article-categories')
  @ApiOperation({ summary: 'List active article categories with published counts' })
  categories() {
    return this.blog.listPublicCategories();
  }

  @Get('article-tags')
  @ApiOperation({ summary: 'List tags used by published articles' })
  tags() {
    return this.blog.listPublicTags();
  }
}
