import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { BlogService } from './blog.service.js';
import {
  CreateArticleDto,
  CreatePreviewTokenDto,
  ListArticlesQueryDto,
  PreviewMarkdownDto,
  ScheduleArticleDto,
  UpdateArticleDto,
} from './dto/article.dto.js';

@ApiTags('Admin blog')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin/articles')
export class AdminArticlesController {
  constructor(private readonly blog: BlogService) {}

  @Get()
  @ApiOperation({ summary: 'List articles in every workflow state' })
  list(@Query() query: ListArticlesQueryDto) {
    return this.blog.list(query);
  }

  @Post('preview')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Render sanitized HTML for the Markdown editor preview' })
  preview(@Body() dto: PreviewMarkdownDto) {
    return this.blog.previewMarkdown(dto.content);
  }

  @Post()
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create a draft article' })
  create(@Body() dto: CreateArticleDto, @CurrentUser() user: AuthenticatedUser) {
    return this.blog.create(dto, user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Read one article with content and tags' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.blog.getForAdmin(id);
  }

  @Patch(':id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update an article' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateArticleDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.blog.update(id, dto, user.id);
  }

  @Delete(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Soft-delete an article and revoke its preview links' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.blog.remove(id, user.id);
  }

  @Post(':id/publish')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Publish immediately' })
  publish(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.blog.publish(id, user.id);
  }

  @Post(':id/schedule')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Schedule publication for a future time' })
  schedule(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ScheduleArticleDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.blog.schedule(id, dto.scheduledFor, user.id);
  }

  @Post(':id/unpublish')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Return a published or scheduled article to draft' })
  unpublish(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.blog.unpublish(id, user.id);
  }

  @Post(':id/archive')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Archive an article' })
  archive(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.blog.archive(id, user.id);
  }

  @Get(':id/revisions')
  @ApiOperation({ summary: 'List recent content revisions' })
  revisions(@Param('id', ParseUUIDPipe) id: string) {
    return this.blog.listRevisions(id);
  }

  @Post(':id/revisions/:revisionId/restore')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Restore a revision as a new draft' })
  restore(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.blog.restoreRevision(id, revisionId, user.id);
  }

  @Post(':id/preview-token')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create a short-lived preview link for drafts' })
  previewToken(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePreviewTokenDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.blog.createPreviewToken(id, dto, user.id);
  }
}
