import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Auth } from '../../identity/auth/decorators/auth.decorator';
import { ValidRoles } from '../../identity/auth/interfaces/valid-roles';
import { CreateAwardGenreDto } from './dto/create-award-genre.dto';
import { UpdateAwardGenreDto } from './dto/update-award-genre.dto';
import { CreateAwardEditionDto } from './dto/create-award-edition.dto';
import { UpdateAwardEditionDto } from './dto/update-award-edition.dto';
import { ReplaceAwardEditionDiscsDto } from './dto/replace-award-edition-discs.dto';
import { AwardsService } from './awards.service';
import { PublicAwardYearQueryDto } from './dto/public-award-year-query.dto';

@Controller('award-genres')
export class AwardsController {
  constructor(private readonly awardsService: AwardsService) {}

  @Get('public')
  findPublicGenres() {
    return this.awardsService.findPublicGenres();
  }

  @Get('public/:id')
  findPublicGenreEdition(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PublicAwardYearQueryDto,
  ) {
    return this.awardsService.findPublicGenreEdition(id, query.year);
  }

  @Get()
  @Auth(ValidRoles.riffvalley)
  findAllGenres() {
    return this.awardsService.findAllGenres();
  }

  @Post()
  @Auth(ValidRoles.riffvalley)
  createGenre(@Body() dto: CreateAwardGenreDto) {
    return this.awardsService.createGenre(dto);
  }

  @Get(':id/editions')
  @Auth(ValidRoles.riffvalley)
  findEditions(@Param('id', ParseUUIDPipe) awardGenreId: string) {
    return this.awardsService.findEditions(awardGenreId);
  }

  @Post(':id/editions')
  @Auth(ValidRoles.riffvalley)
  createEdition(
    @Param('id', ParseUUIDPipe) awardGenreId: string,
    @Body() dto: CreateAwardEditionDto,
  ) {
    return this.awardsService.createEdition(awardGenreId, dto);
  }

  @Get(':id/editions/:editionId')
  @Auth(ValidRoles.riffvalley)
  findEdition(
    @Param('id', ParseUUIDPipe) awardGenreId: string,
    @Param('editionId', ParseUUIDPipe) editionId: string,
  ) {
    return this.awardsService.findEdition(awardGenreId, editionId);
  }

  @Patch(':id/editions/:editionId')
  @Auth(ValidRoles.riffvalley)
  updateEdition(
    @Param('id', ParseUUIDPipe) awardGenreId: string,
    @Param('editionId', ParseUUIDPipe) editionId: string,
    @Body() dto: UpdateAwardEditionDto,
  ) {
    return this.awardsService.updateEdition(awardGenreId, editionId, dto);
  }

  @Put(':id/editions/:editionId/discs')
  @Auth(ValidRoles.riffvalley)
  replaceEditionDiscs(
    @Param('id', ParseUUIDPipe) awardGenreId: string,
    @Param('editionId', ParseUUIDPipe) editionId: string,
    @Body() dto: ReplaceAwardEditionDiscsDto,
  ) {
    return this.awardsService.replaceEditionDiscs(awardGenreId, editionId, dto);
  }

  @Delete(':id/editions/:editionId')
  @Auth(ValidRoles.riffvalley)
  @HttpCode(HttpStatus.NO_CONTENT)
  removeEdition(
    @Param('id', ParseUUIDPipe) awardGenreId: string,
    @Param('editionId', ParseUUIDPipe) editionId: string,
  ) {
    return this.awardsService.removeEdition(awardGenreId, editionId);
  }

  @Get(':id')
  @Auth(ValidRoles.riffvalley)
  findGenre(@Param('id', ParseUUIDPipe) id: string) {
    return this.awardsService.findGenre(id);
  }

  @Patch(':id')
  @Auth(ValidRoles.riffvalley)
  updateGenre(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAwardGenreDto,
  ) {
    return this.awardsService.updateGenre(id, dto);
  }

  @Delete(':id')
  @Auth(ValidRoles.riffvalley)
  @HttpCode(HttpStatus.NO_CONTENT)
  removeGenre(@Param('id', ParseUUIDPipe) id: string) {
    return this.awardsService.removeGenre(id);
  }
}
