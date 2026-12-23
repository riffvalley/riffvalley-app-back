// versions/versions.controller.ts
import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
} from '@nestjs/common';
import { VersionsService } from './versions.service';
import { CreateVersionDto } from './dto/create-version.dto';
import { UpdateVersionDto } from './dto/update-version.dto';
import { CreateVersionItemDto } from './dto/create-version-item.dto';
import { UpdateVersionItemDto } from './dto/update-version-item.dto';
import { CreateInternalVersionItemDto } from './dto/create-internal-version-item.dto';
import { UpdateInternalVersionItemDto } from './dto/update-internal-version-item.dto';
import { InternalVersionItemsQueryDto } from './dto/internal-version-items-query.dto';
import { Auth } from 'src/identity/auth/decorators/auth.decorator';
import { ValidRoles } from 'src/identity/auth/interfaces/valid-roles';

@Controller('versions')
export class VersionsController {
  constructor(private readonly versionsService: VersionsService) {}

  // ---- Version CRUD ----
  @Post()
  @Auth(ValidRoles.superadmin)
  create(@Body() dto: CreateVersionDto) {
    return this.versionsService.create(dto);
  }

  // ---- Independent Items (Backlog) ----
  // Must be before :id routes to avoid conflict
  @Get('items')
  @Auth(ValidRoles.superadmin)
  listIndependentItems() {
    return this.versionsService.listIndependentItems();
  }

  @Get('current/items')
  @Auth(ValidRoles.superadmin)
  listCurrentVersionItems() {
    return this.versionsService.listCurrentVersionItems();
  }

  @Get('internal/items')
  @Auth(ValidRoles.superadmin)
  listInternalItems(@Query() filters: InternalVersionItemsQueryDto) {
    return this.versionsService.listInternalItems(filters);
  }

  @Post('internal/items')
  @Auth(ValidRoles.superadmin)
  createInternalItem(@Body() dto: CreateInternalVersionItemDto) {
    return this.versionsService.createInternalItem(dto);
  }

  @Patch('internal/items/:itemId')
  @Auth(ValidRoles.superadmin)
  updateInternalItem(
    @Param('itemId') itemId: string,
    @Body() dto: UpdateInternalVersionItemDto,
  ) {
    return this.versionsService.updateInternalItem(itemId, dto);
  }

  @Delete('internal/items/:itemId')
  @Auth(ValidRoles.superadmin)
  removeInternalItem(@Param('itemId') itemId: string) {
    return this.versionsService.removeInternalItem(itemId);
  }

  @Post('items')
  @Auth(ValidRoles.superadmin)
  createIndependentItem(@Body() dto: CreateVersionItemDto) {
    return this.versionsService.createItem(dto);
  }

  @Patch('items/:itemId')
  @Auth(ValidRoles.superadmin)
  updateIndependentItem(
    @Param('itemId') itemId: string,
    @Body() dto: UpdateVersionItemDto,
  ) {
    return this.versionsService.updateItem(itemId, dto);
  }

  @Delete('items/:itemId')
  @Auth(ValidRoles.superadmin)
  removeIndependentItem(@Param('itemId') itemId: string) {
    return this.versionsService.removeItem(itemId);
  }

  // ---- Specific Routes (Must be before :id) ----
  @Get('public')
  findPublic() {
    return this.versionsService.findPublic();
  }

  @Get('dev')
  @Auth(ValidRoles.superadmin)
  findDevStatus() {
    return this.versionsService.findDevStatus();
  }

  @Get('draft/latest')
  @Auth(ValidRoles.superadmin)
  findLatestDraft() {
    return this.versionsService.findLatestDraft();
  }

  @Get('production/paginated')
  findProductionPaginated(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const pageNum = page ? parseInt(page, 10) : 1;
    const limitNum = limit ? parseInt(limit, 10) : 9;
    return this.versionsService.findProductionPaginated(pageNum, limitNum);
  }

  @Get('production/latest')
  findLatestProductionVersion() {
    return this.versionsService.findLatestProductionVersion();
  }

  @Get()
  @Auth(ValidRoles.superadmin)
  findAll() {
    return this.versionsService.findAll();
  }

  @Get(':id')
  @Auth(ValidRoles.superadmin)
  findOne(@Param('id') id: string) {
    return this.versionsService.findOne(id);
  }

  @Patch(':id')
  @Auth(ValidRoles.superadmin)
  update(@Param('id') id: string, @Body() dto: UpdateVersionDto) {
    return this.versionsService.update(id, dto);
  }

  @Delete(':id')
  @Auth(ValidRoles.superadmin)
  remove(@Param('id') id: string) {
    return this.versionsService.remove(id);
  }

  // ---- Nested Items CRUD ----
  @Get(':versionId/items')
  @Auth(ValidRoles.superadmin)
  listItems(@Param('versionId') versionId: string) {
    return this.versionsService.listItems(versionId);
  }

  @Post(':versionId/items')
  @Auth(ValidRoles.superadmin)
  createItem(
    @Param('versionId') versionId: string,
    @Body() dto: CreateVersionItemDto,
  ) {
    return this.versionsService.createItem(dto, versionId);
  }

  @Patch(':versionId/items/:itemId')
  @Auth(ValidRoles.superadmin)
  updateItem(
    @Param('versionId') versionId: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateVersionItemDto,
  ) {
    return this.versionsService.updateItem(itemId, dto, versionId);
  }

  @Delete(':versionId/items/:itemId')
  @Auth(ValidRoles.superadmin)
  removeItem(
    @Param('versionId') versionId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.versionsService.removeItem(itemId, versionId);
  }

  @Patch(':id/active')
  @Auth(ValidRoles.superadmin)
  setActive(@Param('id') id: string, @Body('active') active: boolean) {
    return this.versionsService.setActive(id, active);
  }
}
