import {build} from 'esbuild'
import {readFile} from 'node:fs/promises'
// A self-contained ESM reader also usable by the Python app without npm.
const license = await readFile('node_modules/@zip.js/zip.js/LICENSE','utf8')
await build({stdin:{contents:"export {ZipReader, BlobReader, BlobWriter} from '@zip.js/zip.js/lib/zip-core-native.js'",resolveDir:process.cwd()},
  outfile:'zip-reader.js',format:'esm',target:'es2022',bundle:true,minify:true,banner:{js:'/*! @zip.js/zip.js – generated with node build-reader.js\n'+license+'*/'}})
