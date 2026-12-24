# Architecture

Eco has three moving parts. Navidrome is the music server; Eco sits in front of it; yt-dlp and ffmpeg do the downloading.

![How Eco fits together. Phones and computers in a browser, the desktop app, a Roku TV and Subsonic apps reach Eco over HTTPS. Eco passes audio and library requests to Navidrome, which reads the music folder; asks MusicBrainz and iTunes for song information; lets your devices control each other; and downloads songs with yt-dlp and ffmpeg into the music folder, and podcasts and audiobooks into a folder of their own.](images/architecture.svg)

## Why these choices

| Decision | Reason |
|---|---|
| **Navidrome as the server** | Light (about 150 MB at rest with over 1,000 songs), speaks the Subsonic/OpenSubsonic API, has users, playlists, favourites and play counts. Eco does not reimplement any of it. |
| **Eco proxies `/rest/*` untouched** | The web app gets a single origin (no CORS) and any Subsonic client keeps working when pointed at Eco. |
| **No database in Eco** | Users and playlists live in Navidrome. Download history is a CSV; job state is in memory; recents, pins, playlist covers and imported lists are one folder per user. Fewer things to back up. |
| **Authentication reuses Navidrome's** | Each request carries Subsonic credentials (`u`, `t = md5(password+salt)`, `s`); Eco checks them with Navidrome's `ping` and remembers the answer for five minutes. A Navidrome that does not answer is a 502, never a 401, so restarting it does not sign people out of the app or the TV. The password is never stored by the web app. |
| **yt-dlp and ffmpeg are executed, not embedded** | YouTube changes constantly; yt-dlp must be updatable without rebuilding Eco. Tags are written by remuxing with ffmpeg (no re-encoding). |
| **Go, one binary, web app embedded** | Easy to deploy and cross-compile; the web app (React and TypeScript, built with Vite) is compiled into the binary, so running Eco needs neither Node nor separate files. |
| **Navidrome mounts the music read-only** | Only Eco changes files: downloads go to `YouTube/`, and an administrator can delete any song. |
| **The desktop app carries the web app and passes `/api` and `/rest` on** | It is the same app, built into the program, so it opens with no connection; a small server of its own on 127.0.0.1 gives the page the single origin it expects, so the Eco server needs no CORS and works unchanged with any Eco server. |

## Library layout

```
data/music/
├── YouTube/<Album artist>/<Album>/NN - Title.m4a   downloads made by eco
├── Playlists/*.m3u                                  Navidrome imports these as playlists
├── Originals/                                       your own recordings (scripts/upload.sh)
└── Lidarr/                                          Lidarr's root folder (profile "downloads")

data/media/<kind>/<video id>/{media.m4a, media.jpg, meta.json}       imported audio: podcasts, audiobooks, other
data/users/<hash of username>/{state.json, imports.json, added.json, covers/<playlist id>.jpg}  recents, pins, imported lists, the songs this person added and playlist covers
data/backup/artists-<date>/                                           the original files of a clean-up that rewrote artist tags
data/backup/edits-<date>/                                             the original files of songs edited by hand (Edit details)
```

`data/media/` is deliberately **outside** `music/`: Navidrome would otherwise index podcasts and audiobooks as albums and artists and shuffle them into your music. Navidrome never sees these files; Eco serves them itself (with `Range` support, so seeking works).

`Originals/` and `Lidarr/` are kept apart on purpose: Lidarr matches against MusicBrainz and would flag your own music as unrecognised.

## A download, step by step

1. The web app calls `POST /api/download?id=…`. Eco queues a job and answers at once.
2. A worker (one at a time, to be kind to YouTube) reads the track from the catalogue: title, artists, album, cover, length and genres. MusicBrainz's genres come in the same request as the rest (`inc=genres` on the release): the recording's own, or its album's when people voted for none, keeping those with at least half the votes of the top one (at most three). iTunes gives one, `primaryGenreName`. Several are written as `Latin Pop; Reggaeton`, which Navidrome splits.
3. **Choosing the video.** A plain YouTube search runs first (one cheap call that already returns length and channel). Only if that result is not clearly right does Eco also search YouTube Music, which is slower and rate-limited sooner. Each candidate is scored by how far its length is from the catalogue's, penalised for unwanted versions (live, remix, sped up…) unless the song itself is one, and rewarded for official channels. The title must also match: a different song of the same length is rejected.
4. A candidate is accepted automatically only if it is within 10 s and has nothing odd about its title; otherwise the job fails with the reason, so a wrong song never reaches your library.
5. yt-dlp downloads the audio (progress is reported), ffmpeg tags it and embeds the cover, and the file is moved into place.
6. Eco asks Navidrome to scan and looks for the new song, so the app can play it immediately. The job then becomes `ready` with the song's Navidrome ID.

The web app polls `/api/jobs` and draws a spinner, then a progress ring, then a check.

## HTTP API

Everything under `/api` needs the Subsonic credentials as query parameters (`u`, `t`, `s`).

| Endpoint | Returns |
|---|---|
| `GET /api/search?q=` | `songs`, `artists` and `albums` from your library. Never waits for the catalogue |
| `GET /api/search/external?q=` | what the catalogue adds: `external` (songs you do not own, plus the artist's other songs when the query is an artist), `external_albums`, `hide_albums` (library albums the catalogue also returned), and `warning` when it is slow or limiting Eco |
| `GET /api/catalog/albums/{id}` | a whole album from the catalogue, tracks in order; a track you have carries `library` with the song from your library |
| `GET /api/albums/match?name=&artist=` | the whole catalogue album matching a library album, tracks in order with what you have marked; `album` is null when there is none, and the answer is 503 when the catalogue could not say in time, so ask again |
| `GET /api/artists/lookup?name=` | the library artist with exactly this name; `id` is empty when there is none |
| `GET /api/me/library` | your `recents`, `pins` and `covers`; albums Navidrome saw played fill out the recents |
| `POST /api/me/recents`, `POST /api/me/pins` · `DELETE /api/me/{recents,pins}/{type}/{id}` | remember or forget an item (JSON body: `type`, `id`, `name`, how to draw it) |
| `GET`, `PUT`, `DELETE /api/covers/playlists/{id}` | the picture you chose for a playlist (or `favorites`). `PUT` takes a JPEG of at most 2 MB |
| `POST /api/favorites` | make songs of the library your favourites (JSON `songs`: IDs in the order a page lists them, such as an album's), like a playlist's heart; songs the library does not have are left out |
| `POST /api/playlists/{id}/favorites` | make every song of a playlist you can see your favourite, from the last song up so Favorites reads like the playlist; songs that already are keep their date. Answers `added` and `already` |
| `GET /api/discover?artist=` | songs by that artist that are not in your library |
| `GET /api/home` | newest, recently played and most played albums, random songs, recent downloads |
| `GET /api/songs?offset=&limit=&sort=&mine=` | the whole library, paged. `sort` is `added` (the default), `title`, `artist`, `album` or `length`; `mine=1` keeps only the songs you downloaded or added (`data/users/<hash>/added.json`, written for everyone who asked for a download when it joins the library) |
| `POST /api/download?id=` | queue a download; repeated calls for the same song return the same job |
| `POST /api/imports/parse?name=` | read a file (the body) and say which lists it holds, saving nothing |
| `POST /api/imports` · `GET /api/imports`, `/api/imports/{id}` | make or update a playlist from a list (JSON: `name`, `rows`, and `favorites: true` to make its songs your favourites instead, oldest like first, by each row's `added_at` when the file has it for all); list them; one, with each song and whether you have it |
| `POST /api/imports/{id}/sync`, `/download` · `DELETE /api/imports/{id}` | bring its playlist or favourites up to date; queue the songs you lack; forget it (the playlist or the favourites stay) |
| `GET /api/admin/cleanup` | administrators: `duplicates`, combined `artists`, `albums` with no cover or doubtful tags, and the `task` running |
| `POST /api/admin/cleanup/genres` · `DELETE /api/admin/cleanup/task` | administrators: give songs with no genre their album's, from the catalogue (the report's `genres` counts them); stop the clean-up running |
| `GET /api/stats?range=7d\|30d\|90d\|365d\|all&user=&tz=` | statistics: an administrator's are everyone's, or one person's with `user`; anyone else always gets their own. `summary` (totals and the period before, a timeline, hours, weekdays, top songs, artists, albums and genres, `listeners`, recent plays), `people` for an administrator, and `library` |
| `POST /api/admin/cleanup/duplicates`, `/artists` | administrators: delete other copies (JSON: `keep`, `remove`); separate artists (JSON: `names`, and optionally `parts`, where a name splits when a comma belongs to a name: `{"Tyler, The Creator, Kali Uchis": ["Tyler, The Creator", "Kali Uchis"]}`; the parts must give the name back joined with commas) |
| `PUT /api/admin/cleanup/covers/{album}` | administrators: give an album with no cover one (JSON: `catalog`, a catalogue album whose cover the server fetches, or `picture`, a JPEG in base64); written as `cover.jpg` next to its songs, never over a cover that is there |
| `GET /api/media/preview?url=` | what a YouTube link is (title, channel, length, thumbnail), whether it is already imported, and `music` (title, artists, album, year) when YouTube Music says what song it is |
| `POST /api/songs/add` | a song added by hand (JSON: `url`, `title`, `artists`, `track`, `disc`, and `album`: `{library}` an album in the library, `{catalog}` one in the catalogue, or `{name, artists, date, cover: video\|upload\|"", picture}` a new one); queued as the job `link:<video>` |
| `POST /api/media/import?url=&kind=&collection=&part=` | import the audio of a link as `podcast`, `audiobook` or `other`, into a show or book (`collection`; without it, one named after the channel), for a book as part `part` (without it, after its last part once the download ends: several links at once need their numbers); the same video is never imported twice. YouTube's chapters, upload date and description are kept |
| `GET /api/media/playlist?url=` | the videos of a YouTube playlist (`id`, `title`, `duration`, `url`), in order, at most 300, leaving out private and deleted ones; the server builds the playlist's address from its `list` ID |
| `GET /api/media/preview/picture?id=` | a video's picture, whole, to frame as a cover; fetched from YouTube at an address built from the video's ID |
| `GET /api/media?kind=` | imported items, newest first; each says which show or book it is in (`parent`), its place in a book (`part`) and who added it (`added_by`) |
| `GET /api/media/{id}/file`, `/thumb` | the media (with `Range`), its thumbnail |
| `PATCH /api/media/{id}` | change an item's `title`, `description`, the show or book it is in (`parent`, of its kind) or its `part`: whoever added it, or an administrator |
| `GET /api/media/{id}/chapters` | its chapters, the ones that came with the file (`start` in seconds, `title`; `by` on the few people marked before that was removed) |
| `GET`, `POST /api/shows` · `/api/books` | the podcast shows or audiobooks, each with `count`, `duration`, `latest`, `thumb` and `can_edit`; make one (anyone; JSON `title`, `author`, `description`, and for a book `narrator`, `series`, `series_index` and `related`, the IDs of related books) |
| `GET`, `PATCH`, `DELETE /api/shows/{id}` · `/api/books/{id}` | one, with its `items` (a book's parts in order, a show's episodes newest first) and, for a book, its `related` books; change it (`related` left out stays as it is; links are kept on both books); delete it once it is empty, or with `?everything=1` together with its items, only when the person may delete every one. Changing is for whoever made it, or an administrator |
| `PUT /api/books/{id}/order` | put a book's parts in order (JSON `items`: every part's ID once, else 409), numbered from 1; whoever may change the book, even for parts someone else added |
| `GET`, `PUT`, `DELETE /api/shows/{id}/cover` · `/api/books/{id}/cover` | its picture (a JPEG; without one, its first item's thumbnail); set or remove it like changing it |
| `POST /api/uploads` · `GET`, `PUT`, `DELETE /api/uploads/{id}` · `POST /api/uploads/{id}/finish` | send a podcast episode or an audiobook file from a device (anyone; JSON `kind`, `collection`, `name`, `size`, at most `MEDIA_UPLOAD_MAX_MB`): the answer says the largest piece (`chunk`, 32 MB); each piece is a `PUT` with `?offset=` (a piece already received answers 409 with `received`); `finish` checks it with ffprobe (audio only: MP3, M4A/M4B, AAC, Ogg/Opus, FLAC, WAV) and files it with its tags, chapters and picture. Only the sender sees an upload; ones left unfinished go after a day |
| `GET /api/me/progress` · `PUT`, `DELETE /api/me/progress/{id}` · `GET /api/me/continue` | where you are in each podcast episode or audiobook part (`position`, `finished`, `at`: when that was true, in ms; the newer report wins); forget one; what you are in the middle of, the most recently heard first, with its show or book. Yours alone |
| `GET`, `POST /api/me/marks` · `PATCH`, `DELETE /api/me/marks/{id}` | your bookmarks and notes (`item`, `at`, `note`, `shared`), with `?item=` also the notes others shared on it (`shared`, with their `user` and `name`); a note is private unless shared |
| `GET /api/jobs` | your recent jobs (never other people's) with `state` (`queued`, `searching`, `downloading`, `tagging`, `ready`, `error`) and `progress` |
| `GET /api/artists/songs?name=` | every song in the library that names this artist, as the main artist or alongside others, in album order, and `popular`: the IDs of up to ten of them, the most played on the server first (everyone's plays, only the order), then their own songs and the rest to fill the list |
| `GET`, `PUT /api/me/look` | how the app looks for you (`look`, saved by the web app and only kept by the server, a JSON object of at most 32 KB), when it was saved (`at`) and the version of your background picture (`wallpaper`) |
| `GET`, `PUT`, `DELETE /api/me/wallpaper` | your background picture (a JPEG, like the profile picture) |
| `GET`, `PUT /api/me/profile` · `GET`, `PUT`, `DELETE /api/me/banner` | the name others see (`display_name`, empty for the username) and what they may see (`privacy`: `hide_profile`, `hide_top`, `hide_favorites`); the cover of your profile (a JPEG) |
| `GET /api/people` · `GET /api/people/{name}` | everyone who signed in to Eco and shows their profile (you always see yours); one profile: `top` (the order of what they played most in 28 days, never a count), their public `playlists`, the newest `favorites` and `favorite_count`. A hidden part is empty, a hidden profile answers 404 like someone who never signed in |
| `GET /api/people/{name}/favorites`, `/avatar`, `/banner` | all their favourites, newest first; their pictures |
| `POST /api/jams` · `GET /api/jams` · `GET`, `PUT`, `DELETE /api/jams/{id}` | start a Jam (`name`, `public`, `guest_control`); the Jams you may join (public ones, the ones you were invited to, yours) and the one you are in (`mine`); one Jam; change it or end it (its host only) |
| `POST /api/jams/{id}/join`, `/leave`, `/invite` | join a Jam you may see (leaving any other), leave it (the host leaving ends it), let people join a private one (JSON `users`, host only) |
| `POST /api/jams/{id}/queue` · `DELETE /api/jams/{id}/queue/{entry}` · `POST /api/jams/{id}/move`, `/control` | add songs of the library (JSON `songs`: IDs, `next`); take one out (yours, or any with control); move one that has not played; `play`, `pause`, `seek` (`value` in seconds), `next`, `previous`, `jump` (`entry`) |
| `GET /api/jams/{id}/events` · `GET /api/time` | a member's stream (Server-Sent Events): the whole Jam now and after every change (`jam`), then `left` or `ended`; the server's clock in milliseconds, for measuring how far a device's clock is from it |
| `GET /api/listening` · `GET /api/listening/events` | who plays what right now (`user`, `song`, `position` and how many milliseconds ago it was true, `age_ms`); the stream (Server-Sent Events) starts with everyone (`snapshot`) and then sends each change (`listening`, with no `song` when they stop) |
| `GET /api/me` | who you are, whether you are an administrator, which `catalog` answers, and the `version` of Eco (shown in Settings, linked to its release notes) |
| `DELETE /api/admin/songs/{id}` | **administrators only**: delete a song (its file and Navidrome's record of it; `428` until the password is confirmed), for everyone |
| `DELETE /api/media/{id}` | delete an imported item for everyone: whoever added it, or an administrator |
| `POST /api/admin/unlock` | administrators: confirm the password (JSON: `password`), which opens Navidrome's own API to Eco for 15 minutes, for accounts and deleting |
| `GET /api/connect/events?device=&name=&can_volume=` | a device's stream (Server-Sent Events): `devices`, `state`, `command` |
| `POST /api/connect/state?device=` · `POST /api/connect/command?device=` | report what this device plays; send a command to another device of your account |
| `GET /api/connect/poll?device=&name=&can_volume=` | the same events for a device that cannot keep a stream open (the Roku app): waits up to 25 s |
| `POST /api/tv/pair` · `GET /api/tv/pair/{code}?secret=` | a TV asks for a code to show, then collects the sign-in once someone approves it (no sign-in needed) |
| `POST /api/tv/approve` | `{code}`: sign the TV showing it in to your account |
| `GET /api/covers/accent?id=` · `GET /api/covers/shaped?id=&size=&shape=` | for the TV, which cannot read or mask pictures: a cover's dynamic colour (the web app's maths) and the cover cut to the account's corners |
| `/rest/*` | Navidrome's Subsonic API, passed through; `/rest/scrobble` is also counted for statistics |
| `GET /healthz` | liveness |

## Imported media

`internal/media` keeps items on disk (one folder per video, with a `meta.json`), so there is still no database. Only the audio is downloaded, as M4A, with the video's thumbnail as its cover. Only `youtube.com`, `youtu.be` and their subdomains are accepted: letting a signed-in user make the server fetch arbitrary addresses would turn Eco into a probe of your home network. A failed import removes its half-written folder.

## Your library

The library opens on **Recent**: Favorites, then what you pinned, then what you opened or played lately. Favorites are stars in Navidrome, but the app presents them as a playlist with the reserved ID `favorites`. `internal/userdata` stores the recents and pins on the server, so every device shows the same list, with one JSON file per user and a copy in the browser for offline use. That copy is checked before it is used or saved (`isLibraryState`): an answer cut short reaches the app as `{}`, and once saved it would blank the app on every launch.

Playlist covers are stored the same way, because the Subsonic API has nowhere to put them: they appear in Eco only, for the user who chose them. The browser crops the picture to a 640×640 JPEG before uploading, and the server refuses anything that is not a real JPEG.

An album looks the same however you reach it. `/catalog-album/{id}` starts from the catalogue. `/album/{id}` shows the library at once and turns into the same page as soon as the catalogue finds the album, keeping any song it does not list under "Also in your library". Either way you see the whole album with what you have marked and can tick tracks to download. While the catalogue is being asked the page says so, and it asks again when the catalogue runs out of time: `/api/albums/match` answers 503 for "could not say in time", which is different from `album: null`, "no such album". Each answer is cached, so asking again gets further. With no match `/album/{id}` stays what the library holds and keeps playing.

## Lists from elsewhere

**Import a playlist** reads a file: a CSV from any tool or Spotify's account data, which needs no account here and no API. Each list becomes a real Navidrome playlist of the songs the library has, in the list's order. Songs it lacks are only fetched when asked; each joins the playlist as it arrives, and is looked up in the catalogue for its tags and cover. Importing a newer file with the same list name updates the same playlist, keeping songs added by hand. It cannot follow a Spotify playlist by itself: since February 2026 Spotify's API only lists a playlist's songs to its owner, logged in to a developer app owned by someone with Premium.

## Keeping the library tidy

Administrators get **Library clean-up** in Settings. Eco proposes and an administrator decides. *Copies* are songs with the same title, version and first artist within 3 s of each other; deleting one goes through the same identification as any deletion, and the person's favourite and playlists move to the copy that stays. *Artists*: Navidrome treats `Bad Bunny, Chuwi` as one artist, because a comma can be part of a name, but splits `Bad Bunny; Chuwi`. Eco rewrites those tags, keeping a copy of each file in `data/backup/` and only replacing a file once the audio of the new one is proven identical. New downloads are tagged that way from the start. Song IDs, favourites and playlists survive this (checked on a real Navidrome); an album whose album artist changes gets a new ID. *Albums* (`cleanupalbums.go`) lists albums with no cover (no `cover`/`folder`/`front`/`album` picture next to the songs and none inside the files, found with one walk of the music folder, `library.IndexFiles`), no year, songs without a track number or two with the same one, no album artist, titles that still say "(Official Video)", and one album shown twice because its songs disagree. Eco only adds covers: a picture from the catalogue (the server fetches it from the album's ID, never from an address the app sends) or one the person chooses, written as `cover.jpg` in each of the album's folders, which Navidrome prefers to anything else. Other tags are changed one song at a time, below.

*Genres* (`cleanupgenres.go`): songs with no genre get their album's. Asking song by song would take hours at MusicBrainz's one request per second, so the catalogue is asked once per album (`catalog.GenreFinder`: a release-group search and its lookup, or iTunes when MusicBrainz knows none), the biggest albums first, waiting a minute when a catalogue is busy. Only the `genre` tag is added, with `tag.Set` (a copy in `data/backup/genres-<date>/`, the audio proven identical), and a song that has a genre keeps it. It runs in the background and can be stopped.

**Editing a song** (`songtags.go`, administrators only, from the song's ⋯ menu) changes its title, artists, album, album artist, date, track, disc and genre. The form starts from what the file says (`library.ReadSongTags`), not from Navidrome, whose values are for display (`A • B` where the tag says `A; B`), and the server writes only what differs, with `tag.Set`: in place, never moving the file, so the song keeps its ID, favourites and playlists. A copy of each file goes to `data/backup/edits-<date>/` first, and a file is only replaced once its audio is proven identical. A new album, album artist or date makes Navidrome see another album, so the form offers to give the album's other songs the same three tags; without that the song becomes an album of its own.

**Adding a song by hand** (`addsong.go`) is for a song the catalogue does not have, or has wrong: a YouTube link and what the person says it is. The form guesses from the video (`lib/songguess.ts`: YouTube Music's own song details when it has them, else "Artist - Title (Official Video)"), suggests the library's artists, and finds the album in the library, then the catalogue, or takes a new one. Joining an album in the library copies its tags from one of its files (`library.ReadAlbumTags`: name, album artist as written, the full date, track count), because Navidrome tells albums apart by those, and stores the song in that folder when it is one of Eco's (`engine.FetchWith`, which never replaces a file). A new album can take the video's picture, cut square from the middle of its frame on the server.

## The queue

The player's queue is one list in play order (`stores/player.ts`, rules in `lib/queue.ts`). Songs added with *Play next* or *Add to queue* are marked `queued` and wait right after the song playing, before the rest of the album or playlist: *Play next* goes first, *Add to queue* after the songs already waiting. The queue shows them under their own heading, apart from the list they interrupt. They survive starting another album, and jumping to a later song keeps them waiting after it. Every song that has not played can be dragged by its handle (pointer events, so touch and mouse alike) or moved with the arrow keys; a song dropped among the added ones becomes one of them, and one dropped among the album's songs becomes part of it, so the added songs always stay together at the front.

*Autoplay*, the sparkle button beside the player's controls (on the TV too), is off unless chosen, like shuffle and repeat, and remembered on each device (`eco.autoplay`). With it on and nothing repeating, the last song of the queue fetches random songs from the library while it plays (`getRandomSongs`; offline, from what is saved on the device), ten at a time, leaving out what is already in the queue and podcasts or audiobooks. They are marked `auto` and shown under their own heading, and the music carries on until someone pauses or chooses something else. Turning it off takes away the songs it lined up that have not played (`withoutAutoplay`, in both `lib/queue.ts` and the TV's `queue.brs`), so the queue ends where it did before.

The *sleep timer* (the moon: in the top bar of the full-screen player on a phone, beside Autoplay in the deck and on the stage) pauses the music after 5, 10, 15, 20, 30 or 45 minutes or an hour (`lib/sleep.ts`, tested; no other length is accepted). It counts time, not songs: pausing in between does not stop the clock, and while it runs the button shows what is left. When the music ends first (a single song, the end of an album with nothing repeating and no Autoplay), the timer ends with it (`stop` in `stores/player.ts`). The end is a moment on the clock, checked by a timer and again on every `timeupdate`, since a browser may hold back timers in a tab out of sight. It is a player control like any other (`sleep` in `connect.actions`): set from a phone, it runs on the device playing, the TV included (`setSleep` in `Player.brs`), which reports the seconds left; moving the music to another device takes the timer along (`Handoff.sleep`).

## Your look

Everything in Settings › Appearance, Background, Player, Text and Layout is a setting of the web app (`stores/settings.ts`), kept in `localStorage` per user and, unless *Same look everywhere* is off, on the server (`stores/look.ts`, `PUT /api/me/look`). A device takes the account's look when it opens and whenever it comes back to the screen, and sends its own 0.8 s after a change; a change made offline waits and wins once there is a connection. What arrives is checked value by value (`cleanLook` in `lib/look.ts`): a value this version does not know is left out rather than applied. Offline mode, the deck and the choice to share stay with each device.

Behind everything goes the colour of the music, a picture of your own (kept like the profile picture, `data/users/<hash>/wallpaper.jpg`) or the cover playing. Text must stay readable on any picture, so the app measures a small copy of it and lays as much of the page's colour over it as gives text 4.5:1 and muted text 3:1 on all but its hardest tenth (`readableDim` in `lib/color.ts`); the *Darken* slider adds to that, never below it. The full-screen player and the deck show the song as a cover, a turning record, the cover filling the background (under the same readable veil) or just its title. *Favorites colour* gives Favorites the accent instead of its own violet (`--fav` in `styles.css`), so with dynamic colour it follows the music. *Glass* changes how much the floating bars cover (`--glass-a`, `--blur-*` in `styles.css`), and *Card size* the width of cards in shelves and grids (`--card-w`, `--artist-w`, `--grid-min`).

## Screens

Every screen shares one look: behind everything, a slow wash of the cover's colour, with floating glass bars over it. Below 760 px wide it is the phone app, with floating tabs and a mini player above them that opens the full-screen player. From there on the page scrolls by itself below one bar (back, the chosen places, search, your account), with a capsule floating at the bottom for what is playing, which opens the full-screen player. From 1100 px the capsule gives way to the deck, a column beside the page with the song, every control and what comes next, there only while something plays. Its edge toward the page drags like a sidebar's (`deckWidth`, kept on each device, between 300 and 640 px and never leaving the page less than 560 px). The deck, the capsule and the tablet's player open the *stage*: the player alone over the whole tab, as on the TV (Esc closes it). Its controls and the pointer fade after a few seconds without the mouse moving. Album, playlist and artist pages keep the picture and the buttons still in a column of their own once the page is wide enough, which depends on whether the deck is open, so those layouts use container queries rather than the width of the screen.

Styles are Tailwind utilities in the components, with the ones several screens share in `lib/ui.ts`. `styles.css` holds what utilities cannot express: the design tokens the themes change at run time, keyframes and the parts of a range input. `lib/media.ts` and the breakpoints in `styles.css` must agree on the widths.

## Who can see and change what

Songs, podcasts and audiobooks are one shared library. Everything personal stays with its account (statistics too: only an administrator sees other people's numbers): recents, pins, playlist covers, the download queue (`jobs.List(user)`) and connected devices.

The one exception is **People**, by the maintainer's choice: everyone who signs in to Eco on a server has a profile the others can open, read like an artist's page. It shows a name and pictures (the profile picture and a cover, `banner.jpg`), what they played most in the last 28 days (only the order, never how often), their public playlists (Navidrome's own *public* flag, which the playlist's ⋯ menu sets) and their favourites. Everything shows unless its owner hides it in Settings ▸ Your profile, and the server checks that on every request (`userdata.Privacy`, `internal/server/people.go`): a hidden part answers like an empty one and a hidden profile like someone who never signed in. Navidrome only lists accounts to an administrator, so People lists whoever has signed in to Eco (`userdata.Seen`, when `authed` checks a sign-in). Navidrome also only tells each person their own favourites, so Eco keeps a copy (`favorites.json`, IDs newest first), taken with that person's credentials whenever a heart passes through Eco (`/rest/star`, `/rest/unstar`, like the scrobbles), an imported list stars songs, or the app opens and the copy is older than five minutes: a profile shows the favourites as they were the last time their owner used Eco. Songs on a profile carry the asker's own hearts, never the owner's.

What someone is **listening to right now** comes from what their devices already report to Connect: the server reads only the song and whether it plays from the newest report of a playing device (`connect.Hub.Listening`), and a device silent for over a minute plays nothing, since playing devices report every 15 seconds. Nothing else of a report (queue, volume, devices) leaves the account. People and profiles keep one stream open (`/api/listening/events`); the server sends a change when the song changes, starts, stops or jumps (`news`), with the position and how long ago it was true, so each device moves the bar along with its own clock (`lib/listening.ts`). *Show what I'm listening to* off answers like nothing playing. Deleting from the shared library needs a Navidrome administrator, which the server asks Navidrome on every request rather than trusting the app or a remembered sign-in.

Deleting a song has to find its file, and Navidrome's `path` is synthetic. `library.FindSongFile` looks for the exact size in bytes and extension, then confirms the title in the file's tags. Anything other than exactly one match refuses to delete. It is logged, the empty folders left behind are removed, the song leaves everyone's pins and recents, and a Navidrome scan runs.

A scan alone does not remove the song: Navidrome marks it missing and keeps it, with its album greyed out, until an administrator removes it under *Missing Files*. Only Navidrome's own API can do that, and it needs a session opened with a password, so the app asks for the administrator's password before the first deletion (the server keeps the session in memory for 15 minutes, never the password). After the scan Eco removes that one song's record (`DELETE /api/missing`, which only touches songs marked missing), and Navidrome drops the album and artist if they are left empty; Eco then takes those out of everyone's recents and pins too. If the scan has not marked the song missing within a few seconds, the file is still gone and the app says Navidrome lists it under Missing Files.

## Jams: listening together

A Jam (`internal/jam`, `internal/server/jams.go`, `web/src/stores/jam.ts`) is a queue that several people on one server hear at the same moment, each on their own device. Its host makes it public (anyone on the server sees it under People and can join) or private (only the people they invite), and chooses whether the others may pause, skip and reorder or only add songs and take out their own. Someone is in one Jam at a time; many can play at once. Members see each other's names and who added each song, and the people around see who is in a Jam only if they could join it; *Show what I'm listening to* off hides that too. Songs come from the shared library, by ID: the server takes their details from the library, and every member streams them with their own sign-in.

**The server keeps the time.** A Jam says which entry plays, from which position and since when on the server's clock (`Playback`), and the server moves on to the next song when one ends (`Tick`, every 250 ms), dating the next song from the moment the last one ended, so a late tick never shifts anyone. The music does not depend on the host keeping the app open. A Jam ends when its host leaves, after ten minutes with nobody connected, or when the server restarts (it lives in memory).

**Each device follows.** On joining, a device asks the server's clock five times and keeps the quickest answer, taken as made halfway through its trip (`clockOffset` in `lib/jamclock.ts`). It loads the Jam's queue into the player (`player.here`), and every second checks it plays where the Jam is by now; past 0.35 s it jumps, and then leaves the audio three seconds to settle before judging again. A device that finished a song a moment before the server noticed waits instead of going back. Measured in a browser, two devices stayed 5–35 ms apart, through a pause and a change of song. While in a Jam the player's controls go to the Jam (`setJamForward`, ahead of Connect): tapping a song or *Add to queue* adds it, *Play* on an album or playlist becomes *Add to Jam*, and shuffle, repeat and Autoplay are off; volume, speed and the sleep timer stay the device's own. *Play on this device* off only follows and controls, for people in one room with one speaker. Playing on another of your devices waits until you leave the Jam. The TV app does not join Jams yet.

## Playing on another device

`internal/connect` keeps, per account, the devices connected right now. Each device holds a Server-Sent Events stream open, reports what it plays, and receives commands. Everything goes through the server, so devices need not share a network, and the hub is keyed by account: an ID belonging to someone else behaves exactly like one that does not exist. The server does not interpret states or command values, it only checks the action is a known one.

In the web app, `stores/connect.ts` holds `target`, the device being controlled. While it is set, `stores/player.ts` forwards every control there, so screens call the same functions wherever the music is. Only one device plays at a time: when one starts, the others stop and show what plays there. Moving playback sends the whole queue and position to the new device.

The Roku app (`roku/`, [docs/tv.md](tv.md)) is a device like any other, except that it asks for its events (`/api/connect/poll`) instead of keeping a stream open, which a Roku cannot read. `Hub.Hold` keeps it connected for 20 s after each poll, with its events waiting, so it never seems to leave between polls. It only plays: it follows the same queue rules (`components/lib/queue.brs` mirrors `lib/queue.ts`) and the same "only one device plays" rule, and never controls another device. It signs in with a code typed in the web app (`internal/pairing`), so nobody types a password with a remote.

A song goes to another device only if you chose that device. When music simply starts on another device, this one stops and shows what plays there, but tapping a song plays it here. Only a device *starting* to play stops the others, and if two start at the same moment the one with the higher ID keeps playing. A device that does not answer a command within 6 seconds is dropped, because a phone asleep can look connected for a while.

Two limits come from browsers. iOS ignores `audio.volume`, so an iPhone cannot have its volume set (it reports `can_volume` false and the slider hides), and iOS suspends web apps in the background, so a locked iPhone stops answering. And a browser may refuse to start audio on a page nobody has touched: the device then reports `blocked`, and the one controlling it says it needs a tap.

## The desktop app

`desktop/` is Rust and [Tauri](https://tauri.app) around the web app, built with `npm run build:desktop` (the same code; `isDesktop` in `web/src/lib/desktop.ts` turns on what differs). Its window shows a server of its own on `127.0.0.1:27493`, which serves the built app and streams `/api` and `/rest` to the Eco server the person chose, so audio, Connect and uploads behave as from Eco. The server's address is saved by the app (`/desktop/server`), checked first to be an Eco server. The window keeps playing when closed, and every release attaches signed installers and an update list for it. How it works, and what was learned building it: [docs/desktop.md](desktop.md#for-developers).

## Offline in the web app

Everything saved for offline lives in the browser's IndexedDB: audio and cover as Blobs, plus a small record per song. A **collection** (favorites, a playlist, an album) remembers its list of songs, so it can be shown and played with no server. A song can be held by several collections and by an individual save; its files are deleted only when nothing holds it. A downloaded collection follows its songs: when it is opened online, when a song is added to the playlist from the app and when a song becomes a favourite, Eco downloads the new songs (with the same progress as the first time) and releases removed ones (`syncCollectionIfSaved`, `offline.updateCollection`). Each song of a collection shows whether it is saved, downloading (a ring with its percentage) or waiting its turn (a clock). Stopping a download keeps what arrived: the collection is marked `paused`, plays from what it has, is not resumed by itself, and its button offers to download the rest or remove it. The service worker caches only the app shell; audio and data never go through it.

A saved song plays from there with no request for its audio, and so does the next one in the queue; if a saved copy will not play and there is a connection, the retry streams it. The lock screen uses the saved cover too.

Downloads are a queue that outlives a bad moment (`stores/saving.ts`). A collection keeps the list of what to fetch until every song has arrived, and single songs wait in `localStorage`, so the queue picks up by itself when the app opens, returns to the screen or reconnects. A failed song is tried three times, and time in the background or offline does not count. One that still fails is set aside and the others carry on; three failing in a row means the server, so the queue waits and tries them again. A song the library no longer has leaves the collection. Navidrome reports that as HTTP 200 with a JSON error, so an answer is checked before being stored as audio, and a download shorter than announced counts as failed.

Web apps cannot download freely in the background: iPhones freeze them when they leave the screen unless audio is playing, and Safari has no Background Fetch. So the screen stays on while a download runs (a wake lock, released while waiting), and a long download spans several sessions. A native app would be needed for true background downloads.

## The likes workflow (`eco likes`)

For bulk downloads the CSV is the source of truth. Each step reads it, works, and saves after every song, so everything can be stopped and resumed. Before searching or downloading, Eco scans the tags of your whole library and marks songs you already have as `downloaded` (so songs fetched by other means are never fetched twice). A download that finds YouTube demanding a sign-in stops and leaves the remaining songs as `found`.

Liked songs end up as **Navidrome favourites**: `eco likes favorites` stars every downloaded song for the user in `ND_USER`, oldest like first, so Navidrome's newest-first favourites list matches the order of your likes. Songs are matched by title, artist, album and length (Navidrome's `path` is not the file name). Spotify playlists, in contrast, become `.m3u` playlists.

## Statistics

Navidrome only tells each person their own play counts, so Eco counts plays itself (`internal/stats`, `server/stats.go`). The web app and the TV report a song played past its half (or 30 seconds) with `/rest/scrobble`; Eco passes it to Navidrome as before and, once Navidrome has accepted it (which proves who sent it), writes down the song, its artists, album, genres and length in `data/stats/plays.jsonl`, one line of JSON per play, read once into memory. The same song from the same person within a minute counts once. Turning off *Count my plays* stops the scrobbles, so nothing is counted. Apps connected to Navidrome directly are not seen.

Before the first play Eco counts for a person, it imports what they played before from their own Navidrome counts (a count per song and the time of the last play, read with their own sign-in), once (`data/stats/imported.json`). Those have no date for each play, so only *All time* includes them, and plays Eco counted before the import are left out, since the counts already hold them. Minutes are songs' lengths added up: a play counted, not how much of it was heard.

The page (`views/Stats.tsx`) shows minutes, plays, listeners, songs, first listens, minutes a day and genres, each compared with the period before; minutes over time, by hour and by weekday; top songs, artists, albums and genres; and for an administrator, who listens to what, what was just played, and the library itself (songs, hours, genres, how many songs have none). The server decides whose numbers anyone gets, on every request: everyone's only for an administrator.

## Code map

| Path | |
|---|---|
| `cmd/eco` | the CLI: `serve`, `get`, `likes`, `doctor` |
| `internal/server` | HTTP handlers, the Navidrome proxy, the library snapshot |
| `internal/engine` | find the video, download, tag, place the file |
| `internal/match` | normalising titles and scoring candidates (well tested; start here when a wrong song slips through) |
| `internal/ytdlp`, `internal/tag` | wrappers for yt-dlp and ffmpeg |
| `internal/catalog` | what Eco needs from a music catalogue, `musicbrainz` (the default, with its ranking), `itunes` and `Fallback`, which asks the second for what the first could not answer |
| `internal/spotify` | Web API client and the PKCE login (`eco likes export`), and the optional `CATALOG=spotify` |
| `internal/imports` | reading lists of songs from CSV and Spotify's account data |
| `internal/subsonic` | Navidrome client |
| `internal/lists` | the CSV workflow |
| `internal/library` | file naming and the on-disk index |
| `internal/jobs` | the download queue |
| `internal/media` | imported audio on disk |
| `internal/userdata` | each user's recents, pins and playlist covers |
| `internal/stats` | what people play, and the summaries of the statistics page |
| `internal/connect` | devices of one account seeing and controlling each other |
| `internal/pairing` | signing a TV in with a code shown on it and typed on a phone |
| `internal/palette` · `internal/coverart` | a cover's accent colour, and covers cut round, for the TV |
| `desktop/` | the desktop app: `src-tauri/src` holds its server and proxy (`server.rs`), the saved server (`config.rs`), message boxes (`dialogs.rs`), the window and tray (`shell.rs`) and updates (`update.rs`) |
| `web/src` | the web app (React, TypeScript): `lib` talks to the server, `stores` holds the player, downloads, offline storage and settings, `components` and `views` draw them. `make web` builds it into `web/dist`, which is embedded into the binary |
