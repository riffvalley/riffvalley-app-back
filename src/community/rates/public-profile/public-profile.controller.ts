import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { Auth } from 'src/identity/auth/decorators/auth.decorator';
import { PublicProfileAlbumRankingQueryDto } from './dto/public-profile-album-ranking-query.dto';
import { PublicProfileQueryDto } from './dto/public-profile-query.dto';
import { PublicProfileService } from './public-profile.service';

@Controller('users')
export class PublicProfileController {
  constructor(private readonly publicProfileService: PublicProfileService) {}

  @Get(':userId/public-profile')
  @Auth()
  getPublicProfile(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query() query: PublicProfileQueryDto,
  ) {
    return this.publicProfileService.getPublicProfile(userId, query);
  }

  @Get(':userId/public-profile/album-ranking')
  @Auth()
  getAlbumRanking(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query() query: PublicProfileAlbumRankingQueryDto,
  ) {
    return this.publicProfileService.getAlbumRanking(userId, query);
  }
}
