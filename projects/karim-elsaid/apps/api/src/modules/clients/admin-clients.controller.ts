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
import { ClientsService } from './clients.service.js';
import {
  CreateClientContactDto,
  CreateClientDto,
  CreateClientNoteDto,
  ListClientsQueryDto,
  UpdateClientContactDto,
  UpdateClientDto,
} from './dto/client.dto.js';

@ApiTags('Admin clients')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin/clients')
export class AdminClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @ApiOperation({ summary: 'List clients with filtering and pagination' })
  list(@Query() query: ListClientsQueryDto) {
    return this.clients.list(query);
  }

  @Post()
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create a client manually' })
  create(@Body() dto: CreateClientDto, @CurrentUser() user: AuthenticatedUser) {
    return this.clients.create(dto, user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Read a client with contacts, notes, leads, and timeline' })
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.clients.getById(id);
  }

  @Patch(':id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update client details or status' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateClientDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.clients.update(id, dto, user.id);
  }

  @Delete(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Soft-delete a client' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.clients.remove(id, user.id);
  }

  @Post(':id/contacts')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Add a contact to a client' })
  addContact(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateClientContactDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.clients.addContact(id, dto, user.id);
  }

  @Patch(':id/contacts/:contactId')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Update a client contact' })
  updateContact(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('contactId', ParseUUIDPipe) contactId: string,
    @Body() dto: UpdateClientContactDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.clients.updateContact(id, contactId, dto, user.id);
  }

  @Delete(':id/contacts/:contactId')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Remove a client contact' })
  removeContact(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('contactId', ParseUUIDPipe) contactId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.clients.removeContact(id, contactId, user.id);
  }

  @Post(':id/notes')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Add an internal note to a client' })
  addNote(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateClientNoteDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.clients.addNote(id, dto, user.id);
  }
}
