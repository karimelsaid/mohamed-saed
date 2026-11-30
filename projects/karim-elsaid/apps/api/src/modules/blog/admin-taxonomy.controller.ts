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
import {
  CreateCategoryDto,
  CreateTagDto,
  UpdateCategoryDto,
  UpdateTagDto,
} from './dto/taxonomy.dto.js';
import { TaxonomyService } from './taxonomy.service.js';

@ApiTags('Admin blog taxonomy')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin/blog')
export class AdminTaxonomyController {
  constructor(private readonly taxonomy: TaxonomyService) {}

  @Get('categories')
  @ApiOperation({ summary: 'List article categories with usage counts' })
  listCategories() {
    return this.taxonomy.listCategories();
  }

  @Post('categories')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create an article category' })
  createCategory(@Body() dto: CreateCategoryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.taxonomy.createCategory(dto, user.id);
  }

  @Patch('categories/:id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update an article category' })
  updateCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.taxonomy.updateCategory(id, dto, user.id);
  }

  @Delete('categories/:id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Delete an unused category' })
  deleteCategory(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.taxonomy.deleteCategory(id, user.id);
  }

  @Get('tags')
  @ApiOperation({ summary: 'List tags with usage counts' })
  listTags() {
    return this.taxonomy.listTags();
  }

  @Post('tags')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create a tag' })
  createTag(@Body() dto: CreateTagDto, @CurrentUser() user: AuthenticatedUser) {
    return this.taxonomy.createTag(dto, user.id);
  }

  @Patch('tags/:id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update a tag' })
  updateTag(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTagDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.taxonomy.updateTag(id, dto, user.id);
  }

  @Delete('tags/:id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Delete an unused tag' })
  deleteTag(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.taxonomy.deleteTag(id, user.id);
  }
}
