import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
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
import {
  CreateInvoiceDto,
  ListInvoicesQueryDto,
  RecordTransactionDto,
  UpdateInvoiceDto,
} from './dto/finance.dto.js';
import { InvoicesService } from './invoices.service.js';

@ApiTags('Admin invoices')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VIEWER')
@Controller('admin/invoices')
export class AdminInvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  @ApiOperation({ summary: 'List invoices with status, client filter, and pagination' })
  list(@Query() query: ListInvoicesQueryDto) {
    return this.invoices.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Read an invoice with items, ledger, and activity timeline' })
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.getById(id);
  }

  @Post()
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Create a draft invoice; totals are computed server-side' })
  create(@Body() dto: CreateInvoiceDto, @CurrentUser() user: AuthenticatedUser) {
    return this.invoices.create(dto, user.id);
  }

  @Patch(':id')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Edit a draft invoice and recompute totals' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInvoiceDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.invoices.update(id, dto, user.id);
  }

  @Post(':id/issue')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Issue a draft invoice so it can receive payments' })
  issue(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.invoices.issue(id, user.id);
  }

  @Post(':id/void')
  @Roles('EDITOR')
  @ApiOperation({ summary: 'Void an invoice without deleting its ledger entries' })
  voidInvoice(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.invoices.voidInvoice(id, user.id);
  }

  @Post(':id/transactions')
  @Roles('EDITOR')
  @ApiOperation({
    summary: 'Record a payment, refund, reversal, or adjustment (supports Idempotency-Key)',
  })
  recordTransaction(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordTransactionDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.invoices.recordTransaction(id, dto, user.id, idempotencyKey);
  }

  @Delete(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Soft-delete a draft invoice' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.invoices.remove(id, user.id);
  }
}
