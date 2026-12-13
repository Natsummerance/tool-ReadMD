// Maintainer-only, offline. Download the exact six sources into the input folder first.
// Requires Node 24, bsdtar and an empty output folder on the same volume.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {build} from './build-stream-capability-pack.mjs';
const input = path.resolve(process.argv[2]), out = path.resolve(process.argv[3]);
const sources = JSON.parse(fs.readFileSync(new URL('sources.json', import.meta.url)));
const runtime = path.join(out,'runtime');
const files = [];
const sha = async file => {
  const hash = crypto.createHash('sha256');
  for await (const data of fs.createReadStream(file)) hash.update(data);
  return hash.digest('hex');
};
const write = async (name, data, executable = false) => {
  const dest = path.join(runtime,name);
  fs.mkdirSync(path.dirname(dest), {recursive:true});
  if (typeof data === 'string') fs.copyFileSync(data,dest,fs.constants.COPYFILE_EXCL|fs.constants.COPYFILE_FICLONE);
  else fs.writeFileSync(dest,data,{flag:'wx'});
  if (executable) fs.chmodSync(dest,0o755);
  files.push({path:name,size:fs.statSync(dest).size,sha256:await sha(dest),executable});
};
const tar = (file, ...args) => execFileSync(process.env.BSDTAR || 'tar',[...args.slice(0,1),file,...args.slice(1)],{maxBuffer:64*1024*1024});
for (const [name, source] of Object.entries(sources)) {
  const file = path.join(input,name);
  if (await sha(file)!==source.sha) throw Error('Source checksum mismatch '+name);
  if (name.endsWith('.gguf')) {
    await write(name.includes('mmproj')?'models/vision.gguf':'models/ocr.gguf',file);
    continue;
  }
  const platform = name.split('-bin-')[1].split('.')[0].replace('ubuntu','linux').replace('win-cpu','windows');
  const entries = tar(file,'-tf').toString().trim().split('\n').sort();
  for (const entry of entries) {
    const base = path.basename(entry);
    if (base==='LICENSE' && platform==='macos-arm64') await write('licenses/llama-MIT.txt',tar(file,'-xOf',entry));
    if (base==='LICENSE-LLVM-OpenMP') await write('licenses/LLVM-OpenMP.txt',tar(file,'-xOf',entry));
    if (base.endsWith('.so') && !base.startsWith('libggml-')) continue;
    if (base==='libggml-base.so') continue;
    const cli = /^llama-mtmd-cli(?:\.exe)?$/.test(base);
    const library = /^(?:lib)?(?:mtmd|llama(?:-common)?|ggml(?:-(?:base|cpu|blas|metal|rpc))?|ggml-cpu-[\w-]+|libomp)(?:\.1\.0\.0\.dylib|\.so(?:\.1\.0\.0)?|\.dll)$/.test(base);
    if (!cli && !library) continue;
    const target = base.replace('.1.0.0.dylib','.1.dylib').replace('.so.1.0.0','.so.1');
    await write('bin/'+platform+'/'+target,tar(file,'-xOf',entry),cli);
  }
}
await write('licenses/PaddleOCR-Apache-2.0.txt',fs.readFileSync(new URL('Apache-2.0.txt',import.meta.url)));
await write('licenses/sources.json',fs.readFileSync(new URL('sources.json',import.meta.url)));
for (const p of ['macos-arm64','macos-x64','windows-x64','linux-x64']) {
  if (!files.some(f=>f.path.startsWith('bin/'+p+'/') && f.executable)) throw Error('Missing runtime '+p);
}
const manifest = {schema:2,id:'paddleocr',version:'1.8.0-r1',platform:'universal',files,review:{model:'PaddlePaddle/PaddleOCR-VL-1.8-GGUF',runtime:'ggml-org/llama.cpp b12675',licenses:['Apache-2.0','MIT','Apache-2.0 WITH LLVM-exception']}};
const stem = [manifest.id,manifest.version,manifest.platform].join('-');
const manifestPath = path.join(out,stem+'.lock.json'), output=path.join(out,'readmd-'+stem+'.readmd-pack');
fs.writeFileSync(manifestPath,JSON.stringify(manifest),{flag:'wx'});
const result=await build({manifestPath,runtime,output,writeLock:true,gzipOS:255});
console.log(JSON.stringify({...result,manifestSha256:await sha(manifestPath)}));
