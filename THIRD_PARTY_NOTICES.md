# Third-party notices

The app's own code is MIT (see [LICENSE](LICENSE)). This file covers third-party code in the web
build that comes with conditions of its own. The notices, license texts and sources ship with the
site itself, from [static/licenses/](static/licenses/) (served at `licenses/` under the site's base
path, and linked from the page footer).

## LAME MP3 encoder (LGPL)

The MP3 export of a take encodes it with [LAME](https://lame.sourceforge.io) 3.100, compiled to
WebAssembly by [wasm-media-encoders](https://github.com/arseneyr/wasm-media-encoders) 0.7.0 (MIT),
with a few [@swc/helpers](https://github.com/swc-project/swc) functions (Apache-2.0).

- **Notice:** [static/licenses/NOTICE.txt](static/licenses/NOTICE.txt).
- **Licenses:** LAME's GNU Library General Public License v2 (or later) in
  [static/licenses/lame/COPYING.txt](static/licenses/lame/COPYING.txt) and its note in
  [LICENSE.txt](static/licenses/lame/LICENSE.txt); the MIT and Apache-2.0 texts of the other two
  in [static/licenses/](static/licenses/).
- **Source:** the exact LAME source compiled (LAME 3.100 with its `printf` output compiled out,
  [arseneyr/lame@98db548](https://github.com/arseneyr/lame/tree/98db548e8e851defbba3184125ce10725355c332)),
  as `static/licenses/lame/lame-3.100-arseneyr-98db548.tar.gz` (1.5 MB), and wasm-media-encoders'
  C bridge and build files as `static/licenses/wasm-media-encoders/wasm-media-encoders-0.7.0-mp3-sources.tar.gz`.
- **In the build:** LAME and its WebAssembly binary sit in one JavaScript chunk of their own under
  `_app/immutable/workers/chunks/` (it contains the LAME notice from
  [src/lib/mp3/lame.ts](src/lib/mp3/lame.ts)). Only the MP3 export worker
  (`src/lib/mp3/mp3.worker.ts`) loads it, and only when a take is exported.
- **Using a modified LAME:** build wasm-media-encoders 0.7.0 from source with that LAME
  (`make`), install it in place of the `wasm-media-encoders` package and build the app again
  (`bun run build`). The steps are in the notice. Swapping the chunk in a built site does not work:
  the bundler renames the chunk's exports.

## The studio

What the editor at `/` brings besides the app's own code. Settings and Export say the same to the
people who use it.

- **Libraries, all MIT:** [midi-file](https://github.com/carter-thaxton/midi-file) (© 2016 Carter
  Thaxton), [client-zip](https://github.com/Touffy/client-zip) (© 2020 David Junger) and
  [signalsmith-stretch](https://www.npmjs.com/package/signalsmith-stretch) (Geraint Luff, Signalsmith
  Audio).
- **SwiftF0**, the note finder: MIT, © 2025-2026 Lars Nieradzik, shipped with the site in
  [static/studio/swift-f0/](static/studio/swift-f0/) with its license and source.
- **The voice that reads English words aloud**, [tiny-voca](https://huggingface.co/n4ze3m/tiny-voca)
  (n4ze3m): Apache-2.0. It is not part of the site: the browser fetches it from Hugging Face when the
  voice is first switched on, and the page changes it in memory only, to tell it how long each sound is
  and how high ([src/lib/studio/voice/graph.ts](src/lib/studio/voice/graph.ts)).
- **CMU Pronouncing Dictionary**, which comes with that voice in its own signs: BSD, © 1993-2015
  Carnegie Mellon University, with its notice in
  [static/licenses/cmudict/LICENSE.txt](static/licenses/cmudict/LICENSE.txt). How words that aren't in it
  are read is the app's own.
- **The voice that reads Ukrainian words aloud**, [liltts](https://huggingface.co/skypro1111/liltts)
  (© 2026 the liltts authors): its weights are MIT. Not part of the site either: the browser fetches them
  when a song with Ukrainian lines is first read aloud. They were trained on the
  [Ukrainian Emotional Dataset](https://huggingface.co/datasets/skypro1111/ukrainian_emotional_dataset)
  (skypro1111), CC BY 4.0. The dictionary of stresses that comes with them is that of
  [ukrainian-word-stress](https://github.com/lang-uk/ukrainian-word-stress): MIT, © 2022 lang-uk. How
  letters become sounds and numbers words is the app's own
  ([src/lib/studio/voice/ukrainian.ts](src/lib/studio/voice/ukrainian.ts)); no code of liltts is used.
- **Chord statistics** counted from the McGill Billboard annotations (CC0), cited in
  [src/lib/studio/theory/billboard.ts](src/lib/studio/theory/billboard.ts).
- **Stem splitters** are not part of the site: the browser, or the server that splits in its place, fetches
  them from Hugging Face when a song is first split. The authors of BS-RoFormer SW state no license for its weights, and the author of
  HTDemucs calls that of its weights unclear
  ([src/lib/studio/separation/catalog.ts](src/lib/studio/separation/catalog.ts)).
