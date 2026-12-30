import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { typeOrmOptions } from './config/typeorm-options';
import { CrossDomainModule } from './app/cross-domain/cross-domain.module';

// Catalog
import { ArtistsModule } from './catalog/artists/artists.module';
import { CountriesModule } from './catalog/countries/countries.module';
import { AdministrativeRegionsModule } from './catalog/administrative-regions/administrative-regions.module';
import { VenuesModule } from './catalog/venues/venues.module';
import { EventsModule } from './catalog/events/events.module';
import { ToursModule } from './catalog/tours/tours.module';
import { DiscModule } from './catalog/discs/discs.module';
import { GenresModule } from './catalog/genres/genres.module';
import { CatalogImportModule } from './catalog/import/catalog-import.module';
import { CatalogImportV2Module } from './catalog/import/v2/catalog-import-v2.module';
import { ImportsModule } from './imports/imports.module';
import { LastfmModule } from './catalog/lastfm/lastfm.module';
import { CommonModule } from './catalog/overview/common.module';

// Community
import { FavoritesModule } from './community/favorites/favorites.module';
import { CommentsModule } from './community/comments/comments.module';
import { PendingsModule } from './community/pendings/pendings.module';
import { RatesModule } from './community/rates/rates.module';
import { RequestsModule } from './community/requests/requests.module';
import { CommunityDashboardModule } from './community/dashboard/dashboard.module';
import { ActivityHistoryModule } from './community/activity-history/activity-history.module';

// Editorial
import { AsignationsModule } from './editorial/lists/asignations/asignations.module';
import { ListsModule } from './editorial/lists/list.module';
import { ReunionsModule } from './editorial/reunions/reunions.module';
import { PointsModule } from './editorial/reunions/points/points.module';
import { RiffValleyPlaylistModule } from './editorial/playlists/riff-valley-playlists/riff-valley-playlist.module';
import { ContentsModule } from './editorial/contents/contents.module';
import { ArticlesModule } from './editorial/articles/articles.module';
import { VideosModule } from './editorial/videos/videos.module';
import { NationalReleasesModule } from './editorial/national-releases/national-releases.module';
import { SpotifyPlaylistsModule } from './editorial/playlists/spotify-playlists/spotify-playlists.module';
import { TopsModule } from './editorial/tops/tops.module';
import { AwardsModule } from './editorial/awards/awards.module';
import { RoadmapModule } from './editorial/roadmap/roadmap.module';

// Identity
import { AuthModule } from './identity/auth/auth.module';
import { AccessRequestsModule } from './identity/access-requests/access-requests.module';

// Integrations
import { SpotifyIntegrationModule } from './integrations/spotify-integration/spotify-integration.module';
import { TelegramIntegrationModule } from './integrations/telegram-integration/telegram-integration.module';
import { InstagramIntegrationModule } from './integrations/instagram-integration/instagram-integration.module';
import { TiktokIntegrationModule } from './integrations/tiktok-integration/tiktok-integration.module';

// Product
import { NewsModule } from './product/news/news.module';
import { SuggestionsModule } from './product/suggestions/suggestions.module';
import { VersionsModule } from './product/versions/versions.module';
import { AsyncJobsModule } from './async-jobs/async-jobs.module';

@Module({
  imports: [
    ConfigModule.forRoot(),
    ScheduleModule.forRoot({
      cronJobs: !(
        process.env.STAGE === 'dev' &&
        process.env.DISABLE_SCHEDULED_TASKS === 'true'
      ),
    }),
    TypeOrmModule.forRoot(typeOrmOptions()),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 300 }]),

    // Catalog
    ArtistsModule,
    CountriesModule,
    AdministrativeRegionsModule,
    VenuesModule,
    EventsModule,
    ToursModule,
    DiscModule,
    GenresModule,
    CatalogImportModule,
    CatalogImportV2Module,
    ImportsModule,
    LastfmModule,
    CommonModule,

    // Community
    CommentsModule,
    FavoritesModule,
    PendingsModule,
    RatesModule,
    RequestsModule,
    CommunityDashboardModule,
    ActivityHistoryModule,

    // Editorial
    AsignationsModule,
    ListsModule,
    ReunionsModule,
    PointsModule,
    RiffValleyPlaylistModule,
    ContentsModule,
    ArticlesModule,
    VideosModule,
    NationalReleasesModule,
    SpotifyPlaylistsModule,
    TopsModule,
    AwardsModule,
    RoadmapModule,

    // Identity
    AuthModule,
    AccessRequestsModule,

    // Integrations
    SpotifyIntegrationModule,
    TelegramIntegrationModule,
    InstagramIntegrationModule,
    TiktokIntegrationModule,

    // Product
    NewsModule,
    SuggestionsModule,
    VersionsModule,

    // Application composition
    CrossDomainModule,

    // Shared async infrastructure (domain handlers register at runtime)
    AsyncJobsModule,
  ],
})
export class AppModule {}
