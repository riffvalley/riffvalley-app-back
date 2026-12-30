import { Body, Controller, Post } from '@nestjs/common';
import { Auth } from '../identity/auth/decorators/auth.decorator';
import { GetUser } from '../identity/auth/decorators/get-user.decorator';
import { User } from '../identity/auth/entities/user.entity';
import { ValidRoles } from '../identity/auth/interfaces/valid-roles';
import { InspectBatchDto } from './dto/inspect-batch.dto';
import { MaterializeBatchDto } from './dto/materialize-batch.dto';
import { ImportsService } from './imports.service';
import { MaterializeBatchService } from './materialize-batch.service';

@Controller('imports')
export class ImportsController {
  constructor(
    private readonly importsService: ImportsService,
    private readonly materializeBatchService: MaterializeBatchService,
  ) {}

  @Post('inspect-batch')
  inspectBatch(@Body() dto: InspectBatchDto) {
    return this.importsService.inspectBatch(dto);
  }

  @Post('materialize-batch')
  @Auth(ValidRoles.riffvalley)
  materializeBatch(@Body() dto: MaterializeBatchDto, @GetUser() user: User) {
    return this.materializeBatchService.materializeBatch(user.id, dto);
  }
}
