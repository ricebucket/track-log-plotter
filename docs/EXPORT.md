# Exporting tracks

The Export button in the selected track's card saves the track as a file, made in the browser: nothing is uploaded. This page describes what those files hold and why. It doesn't repeat the formats' own specifications ([GPX 1.1](https://www.topografix.com/GPX/1/1/), Garmin's [TrackPointExtension v2](https://www8.garmin.com/xmlschemas/TrackPointExtensionv2.xsd), Google's [KML reference](https://developers.google.com/kml/documentation/kmlreference)); it covers the choices the app makes within them.

## Formats

| Track | GPX | KMZ |
|---|---|---|
| An NMEA or Columbus Fusion log | yes | yes |
| A GPX log | no: it is a GPX file already | yes |
| A combined track | yes | yes |

## File names

- A log keeps its file's name, with " converted" added: `abc.nmea` saves as `abc converted.gpx` and `abc converted.kmz`. A track renamed in the app still takes its file's name.
- A combined track has no file, so it takes its name: `A+B Combined Track.kmz`.
- Characters some systems refuse in file names (`< > : " / \ | ? *`) become `_`.
- Inside the file, the track's name (GPX and KML `<name>`) is the name shown in the app, a renamed track's new name included.

## The rule: the log as it was read

The files hold what the log holds, nothing the app works out:

- Every fix the app kept, in the file's order. Fixes earlier than the one before them stay where the file has them, as on the map.
- Each value as it was read, never interpreted: no speeds worked out from positions, no grades, distances, accuracy estimates or combining weights. A value a fix doesn't have is left out, never written as 0.
- Numbers are written with decimals enough for what a log holds, trailing zeros left off: positions to 8 decimals (about 1 mm); heights, DOPs, speeds and acceleration to 3; courses and the logger's accuracy estimates to 2; the KMZ's heart rate and steps to 1.
- Times are in UTC, ending in `Z`, with milliseconds only where a fix has them. For a log whose times have no time zone, the zone picked on its Properties page is applied. A log that gives times of day but no dates is written with the dates the app reads it on, counting from January 1, 1970, and the file's description says so (GPX `<desc>`, KML `<description>`).
- Units are those of GPX and KML, whatever the log used or the app shows: meters and meters a second.

Two things in the files are the app's own work:

- **Acceleration.** A log's motion-sensor readings (three axes, several a second) are in neither file. The KMZ's `accel` is the strongest reading in each fix's second, as the app shows it.
- **Combined tracks.** A combined track is worked out from its sources, so everything in its file is: a point each second, its position, height, speed and course averaged from the sources as in the app. A point's speed is in the file only where every source in that second's average has a recorded speed (at a fix, or between two fixes that both have one): where one of them has a speed worked out from its positions, the point is written without a speed. A source that isn't in the average there, in a gap or left out, changes nothing. Its sources' button presses come with it, each at its own place. A combined track has no DOPs, satellites or fix type, and is one segment.

## GPX

GPX 1.1, with speed, course and heart rate in Garmin's TrackPointExtension v2, the extension most apps read. Each fix is a `<trkpt>`:

| Element | What it holds |
|---|---|
| `ele` | height above sea level |
| `time` | the fix's time |
| `geoidheight` | the geoid separation |
| `fix` | `dgps` for a corrected fix, and nothing otherwise: a plain fix would need `2d` or `3d`, which the logs don't say, and estimated, hand-entered or simulated positions have no GPX value |
| `sat` | satellites used |
| `hdop`, `vdop`, `pdop` | the dilutions of precision |
| `gpxtpx:hr` | heart rate |
| `gpxtpx:speed` | the speed the file gives, in m/s |
| `gpxtpx:course` | the course, in degrees |

- A new `<trkseg>` starts where the log starts a segment. A gap in time doesn't start one.
- Button presses are waypoints (`<wpt>`) before the track, with their time where the log gives one, and their name: the file's, or their number (`#1`) as on the map.
- The track's `<src>` is the logger's name, where the file gives one.
- GPX has no element for steps, the logger's estimated accuracy or acceleration: the KMZ keeps them.
- A value the types can't hold is left out: a heart rate that isn't a whole number from 1 to 255 (it is rounded to a whole number first), or a course below 0° or over 360°. A course of 360° (to two decimals) is written as 0°, the same direction. A longitude of 180° is written as −180°, the same meridian.
- Heart rate, the logger's name and segments come only from logs that are GPX already, and those are saved as KMZ. A GPX saved from another kind of log, or from a combined track, has none of the three.

## KMZ

A ZIP holding one file, `doc.kml`: KML 2.2 with Google's `gx` extension. It is compressed (deflate) where the browser can, and stored as it is otherwise.

- **The track** is one placemark holding a `gx:Track`: a `<when>` and a `<gx:coord>` (longitude, latitude, height) for each fix, so Google Earth can play it back on its time slider. A log with fixes earlier than the one before them keeps them where the file has them, so the time slider may jump back there.
- **The line** is drawn in the track's badge color from the app, 4 pixels wide.
- **Heights** are above sea level (`altitudeMode` `absolute`). Where a log has no heights for a stretch, the track is split there: the stretch becomes a `gx:Track` of its own, drawn on the ground (`clampToGround`; its height is written as 0 and not used). The pieces go in a `gx:MultiTrack` with `gx:interpolate` 0, so no line or height is made up across a split. A piece also starts where the log starts a segment.
- **Each fix's values** go beside the track as `gx:SimpleArrayData`, declared in a schema named `perFix`: one value per fix, empty where the fix has none, and only the values the log has. Google Earth shows them in the track's elevation profile, under names in the app's language.

  | Field | What it holds |
  |---|---|
  | `speed` | the speed the file gives, in m/s |
  | `course` | the course, in degrees |
  | `hdop`, `vdop`, `pdop` | the dilutions of precision |
  | `hacc`, `vacc` | the logger's estimate of its horizontal and vertical accuracy, in meters |
  | `sats` | satellites used |
  | `fix` | the fix type, in words: GPS, corrected, estimated, entered by hand, simulated |
  | `geoid` | the geoid separation, in meters |
  | `accel` | acceleration in g: the strongest motion-sensor reading in the fix's second |
  | `hr` | heart rate, in beats a minute |
  | `steps` | the step count the file gives |

- **A log without times** becomes a plain `LineString` (a `Point` for a single fix). A plain line has no place for each fix's values, so they aren't in the KMZ; its GPX keeps them.
- **Button presses** are placemarks in a folder named after the app's "Button presses", with a `TimeStamp` where the log gives a time.

## Making the file

The file is made a piece at a time, with a moment for the page between pieces. A file that takes more than half a second shows a notice with its progress and a Cancel button; quicker ones go straight to the browser's downloads.
