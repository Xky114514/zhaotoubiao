import {build} from 'esbuild'
import {cp,mkdir} from 'node:fs/promises'
await cp('public','dist',{recursive:true})
await mkdir('dist/tools',{recursive:true})
for(const [lib,name] of Object.entries({
 'pdfjs-dist/build/pdf.min.mjs':'pdf.mjs','pdfjs-dist/build/pdf.worker.min.mjs':'pdf.worker.mjs',
 'pdfjs-dist/cmaps':'cmaps','pdfjs-dist/standard_fonts':'standard_fonts',
 'tesseract.js/dist/tesseract.min.js':'tesseract.js','tesseract.js/dist/worker.min.js':'worker.js',
 'tesseract.js-core/tesseract-core-lstm.wasm.js':'core.wasm.js',
 '@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz':'chi_sim.traineddata.gz',
 'pdfjs-dist/LICENSE':'pdf-license.txt','tesseract.js/LICENSE.md':'ocr-license.txt'
}))await cp('node_modules/'+lib,'dist/tools/'+name,{recursive:true})
await build({entryPoints:['login.js'],outdir:'dist',platform:'browser',external:['/tools/*'],bundle:true,minify:true,splitting:true,format:'esm',target:'es2022',legalComments:'eof'})

