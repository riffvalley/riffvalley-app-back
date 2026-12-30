import { Body, Controller, Post } from '@nestjs/common';
import { InspectBatchDto } from './dto/inspect-batch.dto';
import { ImportsService } from './imports.service';

@Controller('imports')
export class ImportsController {
  constructor(private readonly importsService: ImportsService) {}

  @Post('inspect-batch')
  inspectBatch(@Body() dto: InspectBatchDto) {
    return this.importsService.inspectBatch(dto);
  }
}
