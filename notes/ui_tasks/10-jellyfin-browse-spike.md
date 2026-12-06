# 10 — Spike: Jellyfin browse queries

Step 3 (Browsing) · Depends on: — · Size: S

## Goal

Settle the open questions in ui_design.md before writing the Jellyfin browser.

## Changes

No production code. Against a real Jellyfin server with an API key, find and
record:

- How to list music libraries (media folders) with only an API key.
- Children queries for a library, a folder, an artist (its albums), an album,
  a playlist and a box set, with `StartIndex`/`Limit` and `TotalRecordCount`.
- A search query across audio, albums, playlists and box sets.
- A lookup by a list of ids, and what a missing id looks like.
- Whether `user_id` changes any of these results. Update the Jellyfin
  `user_id` hint in `locales/en/sources.json` to match; it currently says a
  set user limits browsing to what that user can see, and that streaming
  isn't affected.
- Whether `members()` expands a playlist correctly with `parentId`, or needs
  `/Playlists/{id}/Items`.
- A cheap request for `check()` that fails on a bad key.

Record the findings in ui_design.md "Source adapters" and close the open
questions there. Save trimmed responses as fixtures for task 12.

## Review focus

The fixtures carry no real keys, hostnames or user ids.
