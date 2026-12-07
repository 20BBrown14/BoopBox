# Jellyfin fixtures

Trimmed `/Items`-shaped responses from a Jellyfin 12.4.0 server. Only the
fields the adapter reads are kept. Long lists are cut, and `search_music` and
`search_boxsets` mix results from more than one search so each case appears
once. The queries behind each file are in notes/ui_design.md, "Jellyfin
queries".

| File | Query |
|------|-------|
| `user_views.json` | `/UserViews?userId=` |
| `library_children.json` | `parentId=<music library>` |
| `artist_folder_children.json` | `parentId=<artist with a folder>` |
| `empty.json` | `parentId=<artist without a folder>`, and any empty page |
| `artist_albums.json` | `albumArtistIds=<artist>&includeItemTypes=MusicAlbum&recursive=true` |
| `album_children_page.json` | `parentId=<album>&startIndex=2&limit=3` |
| `playlist_items.json` | `/Playlists/{id}/Items?userId=`, in playlist order |
| `boxset_children.json` | `parentId=<box set>&userId=` |
| `boxset_audio.json` | `parentId=<box set>&recursive=true&includeItemTypes=Audio` |
| `boxset_audio_count.json` | the same with `limit=0`; a movie box set gives `empty.json` |
| `search_music.json` | `searchTerm=&includeItemTypes=Audio,MusicAlbum,Playlist,MusicArtist` |
| `search_boxsets.json` | `searchTerm=&includeItemTypes=BoxSet&fields=Etag` |
| `collections_page.json` | `parentId=<Collections library>&startIndex=150&limit=50&fields=Etag` |
| `lookup.json` | `ids=<track>,<missing>,<playlist>`; the missing id is left out |
