import { mapPublicProfileAlbum } from '../helpers/map-public-profile-album';

describe('mapPublicProfileAlbum', () => {
  it('maps nullable catalogue data and preserves a zero rating', () => {
    expect(
      mapPublicProfileAlbum({
        discId: 'disc-id',
        title: 'Album',
        coverUrl: null,
        artistId: null,
        artistName: null,
        rating: '0.00',
      }),
    ).toEqual({
      discId: 'disc-id',
      title: 'Album',
      coverUrl: null,
      artist: null,
      rating: 0,
    });
  });

  it('rejects inconsistent artist data and invalid scores', () => {
    const row = {
      discId: 'disc-id',
      title: 'Album',
      coverUrl: null,
      artistId: 'artist-id',
      artistName: 'Artist',
      rating: 8,
    };

    expect(() => mapPublicProfileAlbum({ ...row, artistName: null })).toThrow(
      'Public profile album artist identity and name are inconsistent.',
    );
    expect(() => mapPublicProfileAlbum({ ...row, rating: 11 })).toThrow(
      'Public profile album score must be a valid Rate score.',
    );
  });
});
