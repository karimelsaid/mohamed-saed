import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { ContentService } from './content.service.js';
import { CreatePricingPlanDto, UpdatePricingPlanDto } from './dto/pricing-plan.dto.js';
import { CreateProjectDto, UpdateProjectDto } from './dto/project.dto.js';
import { CreateServiceDto, UpdateServiceDto } from './dto/service.dto.js';
import { UpdateSiteProfileDto } from './dto/site-profile.dto.js';
import { CreateTestimonialDto, UpdateTestimonialDto } from './dto/testimonial.dto.js';

@ApiTags('Admin content')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin')
export class AdminContentController {
  constructor(private readonly content: ContentService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Counts used by the admin dashboard' })
  getOverview() {
    return this.content.counts();
  }

  @Get('site')
  @ApiOperation({ summary: 'Read the full site profile, including unpublished values' })
  getSite() {
    return this.content.getSiteProfile();
  }

  @Patch('site')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update the site profile' })
  updateSite(@Body() dto: UpdateSiteProfileDto, @CurrentUser() user: AuthenticatedUser) {
    return this.content.updateSiteProfile(dto, user.id);
  }

  @Get('content/projects')
  @ApiOperation({ summary: 'List projects including drafts' })
  listProjects() {
    return this.content.listAllProjects();
  }

  @Post('content/projects')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create a project' })
  createProject(@Body() dto: CreateProjectDto, @CurrentUser() user: AuthenticatedUser) {
    return this.content.createProject(dto, user.id);
  }

  @Patch('content/projects/:id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update a project' })
  updateProject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProjectDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.content.updateProject(id, dto, user.id);
  }

  @Delete('content/projects/:id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Soft-delete a project' })
  deleteProject(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.content.deleteProject(id, user.id);
  }

  @Get('content/services')
  @ApiOperation({ summary: 'List services including drafts' })
  listServices() {
    return this.content.listAllServices();
  }

  @Post('content/services')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create a service' })
  createService(@Body() dto: CreateServiceDto, @CurrentUser() user: AuthenticatedUser) {
    return this.content.createService(dto, user.id);
  }

  @Patch('content/services/:id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update a service' })
  updateService(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateServiceDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.content.updateService(id, dto, user.id);
  }

  @Delete('content/services/:id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Soft-delete a service' })
  deleteService(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.content.deleteService(id, user.id);
  }

  @Get('content/pricing')
  @ApiOperation({ summary: 'List pricing plans including drafts' })
  listPricing() {
    return this.content.listAllPricingPlans();
  }

  @Post('content/pricing')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create a pricing plan with features' })
  createPricing(@Body() dto: CreatePricingPlanDto, @CurrentUser() user: AuthenticatedUser) {
    return this.content.createPricingPlan(dto, user.id);
  }

  @Patch('content/pricing/:id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update a pricing plan and replace its features when provided' })
  updatePricing(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePricingPlanDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.content.updatePricingPlan(id, dto, user.id);
  }

  @Delete('content/pricing/:id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Soft-delete a pricing plan' })
  deletePricing(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.content.deletePricingPlan(id, user.id);
  }

  @Get('content/testimonials')
  @ApiOperation({ summary: 'List testimonials including drafts' })
  listTestimonials() {
    return this.content.listAllTestimonials();
  }

  @Post('content/testimonials')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create a testimonial' })
  createTestimonial(@Body() dto: CreateTestimonialDto, @CurrentUser() user: AuthenticatedUser) {
    return this.content.createTestimonial(dto, user.id);
  }

  @Patch('content/testimonials/:id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update a testimonial' })
  updateTestimonial(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTestimonialDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.content.updateTestimonial(id, dto, user.id);
  }

  @Delete('content/testimonials/:id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Soft-delete a testimonial' })
  deleteTestimonial(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.content.deleteTestimonial(id, user.id);
  }
}
