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
} from '@nestjs/common';
import { SuggestionsService } from './suggestions.service';
import { CreateSuggestionDto } from './dto/create-suggestion.dto';
import { CreateInternalSuggestionDto } from './dto/create-internal-suggestion.dto';
import { SuggestionsQueryDto } from './dto/suggestions-query.dto';
import { InternalSuggestionQueryDto } from './dto/internal-suggestion-query.dto';
import {
  UpdateSuggestionDto,
  RejectSuggestionDto,
  DoneSuggestionDto,
} from './dto/update-suggestion.dto';
import { Auth } from 'src/identity/auth/decorators/auth.decorator';
import { GetUser } from 'src/identity/auth/decorators/get-user.decorator';
import { User } from 'src/identity/auth/entities/user.entity';
import { ValidRoles } from 'src/identity/auth/interfaces/valid-roles';

@Controller('suggestions')
export class SuggestionsController {
  constructor(private readonly suggestionsService: SuggestionsService) {}

  @Post()
  @Auth()
  create(@Body() dto: CreateSuggestionDto, @GetUser() user: User) {
    return this.suggestionsService.create(dto, user);
  }

  @Post('internal')
  @Auth(ValidRoles.riffvalley)
  createInternal(
    @Body() dto: CreateInternalSuggestionDto,
    @GetUser() user: User,
  ) {
    return this.suggestionsService.createInternal(dto, user);
  }

  @Get()
  @Auth(ValidRoles.superadmin)
  findAll(@Query() filters: SuggestionsQueryDto) {
    return this.suggestionsService.findAll(filters);
  }

  @Get('my')
  @Auth()
  findMine(@GetUser() user: User, @Query() filters: SuggestionsQueryDto) {
    return this.suggestionsService.findByUser(user, filters);
  }

  @Get('internal/my')
  @Auth(ValidRoles.riffvalley)
  findMineInternal(
    @GetUser() user: User,
    @Query() filters: InternalSuggestionQueryDto,
  ) {
    return this.suggestionsService.findInternalByUser(user, filters);
  }

  @Get('internal')
  @Auth(ValidRoles.superadmin)
  findAllInternal(@Query() filters: InternalSuggestionQueryDto) {
    return this.suggestionsService.findAllInternal(filters);
  }

  @Get(':id')
  @Auth(ValidRoles.superadmin)
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.suggestionsService.findOne(id);
  }

  @Patch(':id')
  @Auth(ValidRoles.superadmin)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSuggestionDto,
  ) {
    return this.suggestionsService.update(id, dto);
  }

  @Patch(':id/progress')
  @Auth(ValidRoles.superadmin)
  setInProgress(@Param('id', ParseUUIDPipe) id: string) {
    return this.suggestionsService.setInProgress(id);
  }

  @Patch(':id/reject')
  @Auth(ValidRoles.superadmin)
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectSuggestionDto,
  ) {
    return this.suggestionsService.reject(id, dto);
  }

  @Patch(':id/done')
  @Auth(ValidRoles.superadmin)
  markDone(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DoneSuggestionDto,
  ) {
    return this.suggestionsService.markDone(id, dto);
  }

  @Patch(':id/read')
  @Auth(ValidRoles.superadmin)
  markRead(@Param('id', ParseUUIDPipe) id: string) {
    return this.suggestionsService.markRead(id);
  }

  @Delete(':id')
  @Auth(ValidRoles.superadmin)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.suggestionsService.remove(id);
  }
}
