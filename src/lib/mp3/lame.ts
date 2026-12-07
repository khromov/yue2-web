/*!
 * LAME 3.100 MP3 encoder (https://lame.sourceforge.io), compiled to WebAssembly by
 * wasm-media-encoders 0.7.0 (MIT, https://github.com/arseneyr/wasm-media-encoders).
 * LAME is free software under the GNU Library General Public License, version 2 or later.
 * This chunk is loaded on its own, only to export MP3s. Notices, licenses and the exact source:
 * licenses/NOTICE.txt on the site that serves this file, and https://github.com/khromov/yue2-web
 */
// The only import of the encoder: encode.ts loads this module dynamically, so the bundler puts
// LAME (with the notice above) in a chunk of its own.
export { createMp3Encoder } from 'wasm-media-encoders';
