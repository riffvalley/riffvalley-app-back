import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { TOP_COVER_MAX_BYTES } from './helpers/top-cover';
import { Auth } from '../../identity/auth/decorators/auth.decorator';
import { ValidRoles } from '../../identity/auth/interfaces/valid-roles';
import { CreateTopDto } from './dto/create-top.dto';
import { FindTopsQueryDto } from './dto/find-tops-query.dto';
import { FindPublicTopsQueryDto } from './dto/find-public-tops-query.dto';
import { UpdateTopDto } from './dto/update-top.dto';
import { TopsService } from './tops.service';

@Controller('tops')
export class TopsController {
  constructor(private readonly topsService: TopsService) {}

  @Get('public/years')
  findAvailableYears() {
    return this.topsService.findAvailableYears();
  }

  @Get('public')
  findAllPublic(@Query() query: FindPublicTopsQueryDto) {
    return this.topsService.findAllPublic(query);
  }

  @Get()
  @Auth(ValidRoles.riffvalley)
  findAll(@Query() query: FindTopsQueryDto) {
    return this.topsService.findAll(query);
  }

  @Get(':id')
  @Auth(ValidRoles.riffvalley)
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.topsService.findOne(id);
  }

  @Post()
  @Auth(ValidRoles.riffvalley)
  create(@Body() dto: CreateTopDto) {
    return this.topsService.create(dto);
  }

  @Patch(':id')
  @Auth(ValidRoles.riffvalley)
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTopDto) {
    return this.topsService.update(id, dto);
  }

  @Put(':id/cover')
  @Auth(ValidRoles.riffvalley)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: TOP_COVER_MAX_BYTES, files: 1 },
      fileFilter: (_request, file, callback) => {
        if (
          !['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)
        ) {
          callback(
            new BadRequestException('Image must be JPEG, PNG, or WebP'),
            false,
          );
          return;
        }
        callback(null, true);
      },
    }),
  )
  uploadCover(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file)
      throw new BadRequestException('Multipart field "file" is required');
    return this.topsService.uploadCover(id, file);
  }

  @Delete(':id/cover')
  @Auth(ValidRoles.riffvalley)
  removeCover(@Param('id', ParseUUIDPipe) id: string) {
    return this.topsService.removeCover(id);
  }

  @Delete(':id')
  @Auth(ValidRoles.riffvalley)
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.topsService.remove(id);
  }
}
