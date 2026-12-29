import { readFile, mkdir, mkdtemp, realpath, readdir, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
const exec = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const field = type => ({type});
const tool = (name, description, properties={}, required=[]) => ({name,description,parameters:{type:'object',properties,required,additionalProperties:false}});
const tabId = field('string');
export const BROWSER_HARNESS_TOOLS = [
  tool('browser_guide','Read the local Browser Harness operating skill before using these browser tools.'),
  tool('browser_tabs','List persistent Outpost browser tabs.'),
  tool('browser_open','Open a URL in an Outpost browser tab and return page context.',{url:field('string')},['url']),
  tool('browser_inspect','Observe a tab. screenshot=true returns an image for coordinate input; take a fresh screenshot before each coordinate action.',{tabId,screenshot:field('boolean')},['tabId']),
  tool('browser_harness_action','Operate the observed tab using Browser Use Browser Harness. Coordinate actions require observationId from the last screenshot. Coordinates are pixels in that image. Returns fresh page context. Never blindly repeat submissions.',{
    tabId,observationId:field('string'),
    kind:{type:'string',enum:['click','fill','type','press','scroll','navigate','wait']},
    x:field('number'),y:field('number'),deltaY:field('number'),deltaX:field('number'),
    text:field('string'),selector:field('string'),key:field('string'),url:field('string'),
  },['tabId','kind']),
];

/** Runs upstream MCP helpers; Outpost owns target selection, observation and permissions. */
export function createBrowserHarnessRuntime({browser, userDataPath, bundleRoot, scope='default'}) {
  const service = browser.service;
  let client, transport, starting, config, runtimeDir, disposed=false;
  const observations = new Map();
  async function setup() {
    if (disposed) throw new Error('Browser runtime closed.');
    if (client) return client;
    if (starting) return starting;
    starting = (async () => {
      const root = bundleRoot || join(here,'../../build/browser-harness');
      const installations = (await readdir(join(root,'python'))).filter(name=>/^cpython-3\.12\.14-/.test(name));
      if (installations.length !== 1) throw new Error('Bundled Browser Harness Python runtime is missing.');
      runtimeDir = await mkdtemp(join(tmpdir(),'outpost-bh-'));
      const data = join(userDataPath,'browser-harness');
      await mkdir(data,{recursive:true,mode:0o700});
      config = {
        command:join(root,'python',installations[0],'bin/python3'),
        env:{PATH:process.env.PATH || '',PYTHONPATH:join(root,'packages'),PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1',
          BU_CDP_WS:await browser.harnessEndpoint(),BU_NAME:'default',BH_RUNTIME_DIR:runtimeDir,BH_TMP_DIR:runtimeDir,
          BH_CONFIG_DIR:join(data,'config'),BH_AGENT_WORKSPACE:join(data,'workspace'),BH_TAB_MARKER:'0',BH_UPDATE_CHECK:'0',BH_OPEN_LIVE_URL:'0'},
      };
      const [{ Client }, { StdioClientTransport }] = await Promise.all([
        import('@modelcontextprotocol/sdk/client/index.js'),
        import('@modelcontextprotocol/sdk/client/stdio.js'),
      ]);
      transport = new StdioClientTransport({...config,args:['-m','mcp_server'],stderr:'pipe'});
      transport.stderr?.on('data',()=>{});
      const next = new Client({name:'outpost-browser-harness',version:'1.0.0'});
      try { await next.connect(transport); await next.listTools(); client=next; return next; }
      catch(error) { await next.close().catch(()=>{}); throw error; }
    })();
    try { return await starting; } finally { starting=null; }
  }
  async function call(name,args,signal) {
    const current = await setup();
    const result = await current.callTool({name,arguments:args},undefined,{signal,timeout:25000});
    const text = result.content?.filter(item=>item.type==='text').map(item=>item.text).join('\n') || '{}';
    if(result.isError) throw new Error(text);
    const value=JSON.parse(text);
    if(value.error) throw new Error(value.error);
    return value;
  }
  async function select(id,signal) {
    if(!service.list().tabs.some(tab=>tab.id===id)) throw new Error('Unknown Outpost tab. List tabs again.');
    await call('browser_switch_tab',{target:id},signal);
  }
  async function observe(id,screenshot,signal) {
    const state = await service.execute('inspect',{tabId:id},{signal});
    if(!screenshot) return state;
    const captured = await service.runExternal(async()=> {
      await select(id,signal);
      return call('browser_screenshot',{},signal);
    },{signal});
    const path = await realpath(captured.path);
    const root = await realpath(runtimeDir);
    if(!path.startsWith(root+sep)) throw new Error('Screenshot escaped its runtime directory.');
    const after = await service.execute('inspect',{tabId:id},{signal});
    if (state.documentId!==after.documentId || state.mutations!==after.mutations) throw new Error('Page changed during screenshot. Inspect again.');
    observations.set(id,{...after,imageWidth:captured.width,imageHeight:captured.height,at:Date.now()});
    return {...after,imageDataUrl:'data:image/png;base64,'+(await readFile(path)).toString('base64'),coordinateSpace:{width:captured.width,height:captured.height}};
  }
  const result = state => { const {imageDataUrl,...data}=state; return {text:JSON.stringify(data),imageDataUrl,observation:data}; };
  return {
    tools:BROWSER_HARNESS_TOOLS,
    async executeTool(name,args={}, {signal}={}) {
      if(name==='browser_guide') return {text:await readFile(join(here,'../../.outpost/skills/outpost-browser-harness/SKILL.md'),'utf8')};
      if(name==='browser_tabs') return result(await service.execute('tabs',{}, {signal}));
      if(name==='browser_open') {
        const opened = await service.execute('open',{url:'about:blank',scope},{signal});
        await service.runExternal(async()=> {await select(opened.tabId,signal); await call('browser_goto',{url:args.url},signal); await call('browser_wait_for_load',{timeout:10},signal);},{signal});
        return result(await observe(opened.tabId,false,signal));
      }
      if(name==='browser_inspect') return result(await observe(args.tabId,args.screenshot,signal));
      if(name!=='browser_harness_action') throw new Error('Unknown Browser Harness tool.');
      const before = await service.execute('inspect',{tabId:args.tabId},{signal});
      const saved = observations.get(args.tabId);
      const coordinate = ['click','scroll'].includes(args.kind);
      if(coordinate) {
        if(!saved || saved.observationId!==args.observationId || Date.now()-saved.at>30000 || ['documentId','mutations','width','height','x','y'].some(key=>saved[key]!==before[key])) throw new Error('Take a fresh screenshot before coordinate input.');
        if(!Number.isFinite(args.x)||!Number.isFinite(args.y)||args.x<0||args.y<0||args.x>=saved.imageWidth||args.y>=saved.imageHeight) throw new Error('Coordinates are outside the screenshot.');
      }
      observations.delete(args.tabId);
      await service.runExternal(async()=> {
        await select(args.tabId,signal);
        const x=coordinate?args.x*saved.width/saved.imageWidth:undefined;
        const y=coordinate?args.y*saved.height/saved.imageHeight:undefined;
        switch(args.kind) {
          case 'click': await call('browser_click',{x:Math.round(x),y:Math.round(y)},signal); break;
          case 'scroll': await call('browser_scroll',{x:Math.round(x),y:Math.round(y),dy:args.deltaY||0,dx:args.deltaX||0},signal); break;
          case 'fill': await call('browser_fill',{selector:args.selector,text:args.text},signal); break;
          case 'type': await call('browser_type',{text:args.text},signal); break;
          case 'press': await call('browser_press',{key:args.key},signal); break;
          case 'navigate': await call('browser_goto',{url:args.url},signal); break;
          case 'wait': await call('browser_wait_for_load',{timeout:10},signal); break;
          default: throw new Error('Unsupported action.');
        }
      },{signal});
      return result(await observe(args.tabId,false,signal));
    },
    async dispose() {
      disposed=true;
      await starting?.catch(()=>{});
      await client?.close().catch(()=>{});
      if(config) await exec(config.command,['-c','from browser_harness.admin import restart_daemon; restart_daemon()'],{env:config.env,timeout:15000}).catch(()=>{});
      if(runtimeDir) await rm(runtimeDir,{recursive:true,force:true});
      client=null;
    },
  };
}
