import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ContentService } from './content.service.js';

@ApiTags('Public content')
@Controller('public')
export class ContentController {
  constructor(private readonly content: ContentService) {}

  @Get('site')
  @Header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
  @ApiOperation({ summary: 'Public brand profile, contact details, and skills' })
  getSite() {
    return this.content.getSiteProfile();
  }

  @Get('projects')
  @Header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
  @ApiOperation({ summary: 'Published portfolio projects' })
  @ApiQuery({ name: 'featured', required: false, type: Boolean })
  getProjects(@Query('featured') featured?: string) {
    return this.content.listProjects(featured === 'true');
  }

  @Get('projects/:slug')
  @Header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
  @ApiOperation({ summary: 'A published project by slug' })
  getProject(@Param('slug') slug: string) {
    return this.content.getProjectBySlug(slug);
  }

  @Get('services')
  @Header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
  @ApiOperation({ summary: 'Published services' })
  getServices() {
    return this.content.listServices();
  }

  @Get('pricing')
  @Header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
  @ApiOperation({ summary: 'Published pricing plans with features' })
  getPricing() {
    return this.content.listPricingPlans();
  }

  @Get('testimonials')
  @Header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
  @ApiOperation({ summary: 'Published client testimonials' })
  getTestimonials() {
    return this.content.listTestimonials();
  }
}
