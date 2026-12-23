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
} from '@nestjs/common';
import { Auth } from '../../identity/auth/decorators/auth.decorator';
import { ValidRoles } from '../../identity/auth/interfaces/valid-roles';
import { CreateRoadmapLabelDto } from './dto/create-roadmap-label.dto';
import { CreateRoadmapObjectiveDto } from './dto/create-roadmap-objective.dto';
import { CreateRoadmapVersionDto } from './dto/create-roadmap-version.dto';
import { CreateRoadmapYearDto } from './dto/create-roadmap-year.dto';
import { MoveRoadmapObjectiveDto } from './dto/move-roadmap-objective.dto';
import { ReorderRoadmapObjectivesDto } from './dto/reorder-roadmap-objectives.dto';
import { UpdateRoadmapLabelDto } from './dto/update-roadmap-label.dto';
import { UpdateRoadmapObjectiveDto } from './dto/update-roadmap-objective.dto';
import { UpdateRoadmapVersionDto } from './dto/update-roadmap-version.dto';
import { UpdateRoadmapYearDto } from './dto/update-roadmap-year.dto';
import { RoadmapLabelService } from './roadmap-label.service';
import { RoadmapService } from './roadmap.service';

@Controller('roadmap')
export class RoadmapController {
  constructor(
    private readonly roadmapService: RoadmapService,
    private readonly roadmapLabelService: RoadmapLabelService,
  ) {}

  @Get()
  findRoadmap() {
    return this.roadmapService.findRoadmap();
  }

  @Get('years')
  findYears() {
    return this.roadmapService.findYears();
  }

  @Post('years')
  @Auth(ValidRoles.riffvalley)
  createYear(@Body() dto: CreateRoadmapYearDto) {
    return this.roadmapService.createYear(dto);
  }

  @Get('years/:yearId')
  findYear(@Param('yearId', ParseUUIDPipe) yearId: string) {
    return this.roadmapService.findYear(yearId);
  }

  @Patch('years/:yearId')
  @Auth(ValidRoles.riffvalley)
  updateYear(
    @Param('yearId', ParseUUIDPipe) yearId: string,
    @Body() dto: UpdateRoadmapYearDto,
  ) {
    return this.roadmapService.updateYear(yearId, dto);
  }

  @Delete('years/:yearId')
  @Auth(ValidRoles.riffvalley)
  @HttpCode(HttpStatus.NO_CONTENT)
  removeYear(@Param('yearId', ParseUUIDPipe) yearId: string) {
    return this.roadmapService.removeYear(yearId);
  }

  @Get('years/:yearId/versions')
  findVersionsByYear(@Param('yearId', ParseUUIDPipe) yearId: string) {
    return this.roadmapService.findVersionsByYear(yearId);
  }

  @Post('years/:yearId/versions')
  @Auth(ValidRoles.riffvalley)
  createVersion(
    @Param('yearId', ParseUUIDPipe) yearId: string,
    @Body() dto: CreateRoadmapVersionDto,
  ) {
    return this.roadmapService.createVersion(yearId, dto);
  }

  @Get('versions/:versionId')
  findVersion(@Param('versionId', ParseUUIDPipe) versionId: string) {
    return this.roadmapService.findVersion(versionId);
  }

  @Patch('versions/:versionId')
  @Auth(ValidRoles.riffvalley)
  updateVersion(
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @Body() dto: UpdateRoadmapVersionDto,
  ) {
    return this.roadmapService.updateVersion(versionId, dto);
  }

  @Delete('versions/:versionId')
  @Auth(ValidRoles.riffvalley)
  @HttpCode(HttpStatus.NO_CONTENT)
  removeVersion(@Param('versionId', ParseUUIDPipe) versionId: string) {
    return this.roadmapService.removeVersion(versionId);
  }

  @Get('versions/:versionId/objectives')
  findObjectivesByVersion(
    @Param('versionId', ParseUUIDPipe) versionId: string,
  ) {
    return this.roadmapService.findObjectivesByVersion(versionId);
  }

  @Post('versions/:versionId/objectives')
  @Auth(ValidRoles.riffvalley)
  createObjective(
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @Body() dto: CreateRoadmapObjectiveDto,
  ) {
    return this.roadmapService.createObjective(versionId, dto);
  }

  @Put('versions/:versionId/objectives/reorder')
  @Auth(ValidRoles.riffvalley)
  reorderObjectives(
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @Body() dto: ReorderRoadmapObjectivesDto,
  ) {
    return this.roadmapService.reorderObjectives(versionId, dto);
  }

  @Get('objectives/:objectiveId')
  findObjective(@Param('objectiveId', ParseUUIDPipe) objectiveId: string) {
    return this.roadmapService.findObjective(objectiveId);
  }

  @Patch('objectives/:objectiveId')
  @Auth(ValidRoles.riffvalley)
  updateObjective(
    @Param('objectiveId', ParseUUIDPipe) objectiveId: string,
    @Body() dto: UpdateRoadmapObjectiveDto,
  ) {
    return this.roadmapService.updateObjective(objectiveId, dto);
  }

  @Delete('objectives/:objectiveId')
  @Auth(ValidRoles.riffvalley)
  @HttpCode(HttpStatus.NO_CONTENT)
  removeObjective(@Param('objectiveId', ParseUUIDPipe) objectiveId: string) {
    return this.roadmapService.removeObjective(objectiveId);
  }

  @Patch('objectives/:objectiveId/move')
  @Auth(ValidRoles.riffvalley)
  moveObjective(
    @Param('objectiveId', ParseUUIDPipe) objectiveId: string,
    @Body() dto: MoveRoadmapObjectiveDto,
  ) {
    return this.roadmapService.moveObjective(objectiveId, dto);
  }

  @Get('labels')
  findLabels() {
    return this.roadmapLabelService.findAll();
  }

  @Post('labels')
  @Auth(ValidRoles.riffvalley)
  createLabel(@Body() dto: CreateRoadmapLabelDto) {
    return this.roadmapLabelService.create(dto);
  }

  @Get('labels/:labelId')
  findLabel(@Param('labelId', ParseUUIDPipe) labelId: string) {
    return this.roadmapLabelService.findOne(labelId);
  }

  @Patch('labels/:labelId')
  @Auth(ValidRoles.riffvalley)
  updateLabel(
    @Param('labelId', ParseUUIDPipe) labelId: string,
    @Body() dto: UpdateRoadmapLabelDto,
  ) {
    return this.roadmapLabelService.update(labelId, dto);
  }

  @Delete('labels/:labelId')
  @Auth(ValidRoles.riffvalley)
  @HttpCode(HttpStatus.NO_CONTENT)
  removeLabel(@Param('labelId', ParseUUIDPipe) labelId: string) {
    return this.roadmapLabelService.remove(labelId);
  }
}
