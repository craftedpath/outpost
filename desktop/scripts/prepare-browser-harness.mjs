import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {access,readFile,writeFile,mkdir} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const exec=promisify(execFile);
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export async function prepareBrowserHarness({arch=process.arch}={}) {
  if(process.platform!=='darwin'||arch!==process.arch) throw new Error('Build Browser Harness on the target macOS architecture.');
  const output=join(root,'build/browser-harness');
  const installation=`cpython-3.12.14-macos-${arch==='arm64'?'aarch64':'x86_64'}-none`;
  const python=join(output,'python',installation,'bin/python3');
  const requirements=join(root,'scripts/browser-harness-requirements.txt');
  const requirementsSha256=createHash('sha256').update(await readFile(requirements)).digest('hex');
  await mkdir(output,{recursive:true});
  const uv=process.env.ORBIT_BUILD_UV || 'uv';
  try {await access(python);} catch {
    await exec(uv,['python','install','3.12.14','--no-bin'],{env:{...process.env,UV_PYTHON_INSTALL_DIR:join(output,'python')},timeout:180000});
  }
  const env={...process.env,BH_HOME:join(output,'.verify'),BH_AGENT_WORKSPACE:join(output,'.verify/workspace'),PYTHONPATH:join(output,'packages'),PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1'};
  let valid=false;
  try {
    const {stdout}=await exec(python,['-c',`import importlib.metadata as m, pathlib; expected=[s.strip().split('==') for s in pathlib.Path(${JSON.stringify(requirements)}).read_text().splitlines() if s.strip()]; assert all(m.version(n)==v for n,v in expected); print('ok')`],{env});
    valid=stdout.trim()==='ok';
  } catch { /* Install the pinned build dependencies below. */ }
  if(!valid) await exec(uv,['pip','install','--python',python,'--target',join(output,'packages'),'-r',requirements],{timeout:180000});
  await exec(python,['-c',"import mcp_server, browser_harness.helpers; import importlib.metadata as m; assert m.version('browser-harness')=='0.1.13'"],{env});
  await writeFile(join(output,'manifest.json'),JSON.stringify({version:'0.1.13',python:'3.12.14',installation,arch,requirementsSha256},null,2));
  return output;
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) console.log(await prepareBrowserHarness());
