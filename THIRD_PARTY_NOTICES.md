# Third-party notices

## Nunito

The VoxStage wordmark uses Nunito, bundled locally under the SIL Open Font License
1.1. Font and license: `fonts/Nunito-Variable.ttf`, `fonts/OFL-Nunito.txt`.
Source: https://github.com/google/fonts/tree/main/ofl/nunito

## Manrope

The original lyric font, Manrope, is bundled locally under the SIL Open Font
License 1.1. Font and license: `fonts/Manrope-Variable.ttf`, `fonts/OFL-Manrope.txt`.
Source: https://github.com/google/fonts/tree/main/ofl/manrope

## Additional interface and lyric fonts

DM Sans, Outfit and Rubik are bundled under the SIL Open Font License 1.1.
Font files and licenses are in `fonts/` (`DMSans-Variable.ttf`,
`Outfit-Variable.ttf`, `Rubik-Variable.ttf` and their `OFL-*.txt` files).
Sources: https://github.com/google/fonts/tree/main/ofl/dmsans,
https://github.com/google/fonts/tree/main/ofl/outfit,
https://github.com/google/fonts/tree/main/ofl/rubik.

## Windows portable runtime

The Windows portable release bundles CPython 3.13 (its `LICENSE.txt` is included),
yt-dlp and its installed dependencies (their distribution notices are retained),
Node.js (`licenses/Node.txt`) and FFmpeg (`licenses/FFmpeg.txt`).
FFmpeg is the imageio-ffmpeg v7.1 Windows binary already used by the project.
Its upstream build and source references are available from
[imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg) and
[FFmpeg](https://ffmpeg.org/download.html).

## SoundTouchJS

Real-time tempo and pitch use the AudioWorklet processor from [`@soundtouchjs/audio-worklet` 2.1.1](https://github.com/cutterbl/SoundTouchJS), copyright Steve “Cutter” Blades, distributed under MPL-2.0. The modified source, license and archive integrity are included in `audio/vendor`. VoxStage adds output buffering, tail drainage, delay metrics and processor shutdown; the pitch/stretch algorithms are unchanged.

## Android yt-dlp integration

The Android app uses [`yt-dlp-android`](https://github.com/ffmpegkit-maintained/yt-dlp-android), distributed under the MIT License. Its Android archive bundles CPython and yt-dlp; their respective licenses and notices are included by the upstream package. YouTube extraction behavior depends on upstream yt-dlp and may change as YouTube changes its service.

## QuickJS (Android)

Android includes the MIT-licensed QuickJS 2026-06-04 CLI by Fabrice Bellard and Charlie Gordon to run YouTube challenge scripts. Official source: https://bellard.org/quickjs/. Source download is checksum-pinned in `native-app/scripts/build-quickjs-android.py`; the interactive REPL is omitted. The license is included in Android assets as `QuickJS-LICENSE.txt`. The yt-dlp-ejs solver is bundled with yt-dlp under its upstream terms.

## three.js

The Meta Quest stage (`vr/`) bundles three.js r170 under the MIT License.
File and license: `vr/vendor/three.module.min.js`, `vr/vendor/three-LICENSE`.
Source: https://github.com/mrdoob/three.js

## lrc.red

Optional word-by-word lyrics (experimental, off by default) come from
https://lrc.red under its API terms: requests identify the app with a contact
address entered by the user, and lrc.red is credited and linked wherever its
lyrics are shown.
