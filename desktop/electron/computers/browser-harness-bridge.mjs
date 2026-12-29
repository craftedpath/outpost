import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { browserUrl } from './browser-cdp.mjs';

/** A private CDP endpoint for registered browser content, never the Outpost renderer. */
export async function createBrowserHarnessBridge({ service, createTab, contentsFor, wake = async () => {} }) {
  const token = randomUUID();
  const server = createServer((_request, response) => { response.writeHead(404); response.end(); });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
  const subscriptions = new Map();
  const sessions = new Map();
  const targetInfo = (tab) => ({ targetId: tab.id, type: 'page', title: tab.title || '', url: tab.url || 'about:blank', attached: true, canAccessOpener: false, browserContextId: 'outpost-browser' });
  const tabs = () => service.list().tabs.filter(tab => contentsFor(tab.id));
  const check = () => service.checkExternalAccess();
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/' + token || request.headers.origin) { socket.destroy(); return; }
    sockets.handleUpgrade(request, socket, head, ws => sockets.emit('connection', ws));
  });
  sockets.on('connection', socket => {
    const ownSessions = new Set();
    socket.on('message', async bytes => {
      let request;
      try {
        request = JSON.parse(bytes.toString());
        check();
        const { method, params = {}, sessionId } = request;
        let result = {};
        if (method === 'Target.getTargets') result = { targetInfos: tabs().map(targetInfo) };
        else if (method === 'Target.getTargetInfo') {
          const tab = tabs().find(tab => tab.id === params.targetId);
          if (!tab) throw new Error('Target is not an Outpost browser tab.');
          result = { targetInfo: targetInfo(tab) };
        } else if (method === 'Target.createTarget') {
          const id = await createTab({url: browserUrl(params.url), scope: 'browser-harness'});
          result = { targetId: id };
        } else if (method === 'Target.attachToTarget') {
          const contents = contentsFor(params.targetId);
          if (!contents) throw new Error('Target is not an Outpost browser tab.');
          await wake(params.targetId);
          const existing = [...ownSessions].find(sid => sessions.get(sid) === params.targetId);
          if (existing) { socket.send(JSON.stringify({id:request.id,result:{sessionId:existing}})); return; }
          const sid = randomUUID();
          sessions.set(sid, params.targetId); ownSessions.add(sid);
          if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
          const listener = (_event, method, params) => {
            if (socket.readyState === 1) socket.send(JSON.stringify({ method, params, sessionId: sid }));
          };
          contents.debugger.on('message', listener);
          subscriptions.set(sid, () => contents.debugger.removeListener('message', listener));
          result = { sessionId: sid };
        } else if (method === 'Target.detachFromTarget') {
          if (!ownSessions.has(params.sessionId)) throw new Error('Unknown session.');
          subscriptions.get(params.sessionId)?.(); subscriptions.delete(params.sessionId);
          sessions.delete(params.sessionId); ownSessions.delete(params.sessionId);
        } else if (method === 'Browser.getVersion') result = {protocolVersion:'1.3',product:'Chrome/'+process.versions.chrome,revision:'Outpost',userAgent:'Outpost Mac OS X',jsVersion:process.versions.v8};
        else if (method === 'Target.setDiscoverTargets' || method === 'Target.setAutoAttach') result = {};
        else {
          if (!ownSessions.has(sessionId)) throw new Error('Unknown browser session.');
          const id = sessions.get(sessionId);
          const contents = contentsFor(id);
          if (!contents || contents.isDestroyed()) throw new Error('Browser tab closed.');
          if (!/^(Page|Runtime|DOM|Accessibility|Input|Network|Emulation)\./.test(method)) throw new Error('Unsupported browser command.');
          if (method === 'Page.navigate') browserUrl(params.url);
          if (method === 'Page.setWebLifecycleState' || method === 'Page.crash') throw new Error('Unsupported browser command.');
          await wake(id);
          if (method.startsWith('Input.')) await service.activateExternalTab(id);
          check();
          result = await contents.debugger.sendCommand(method, params);
        }
        if (socket.readyState === 1) socket.send(JSON.stringify({id:request.id,result}));
      } catch (error) {
        if (socket.readyState === 1 && request?.id !== undefined) socket.send(JSON.stringify({id:request.id,error:{code:-32000,message:error.message}}));
      }
    });
    socket.on('close', () => { for (const sid of ownSessions) { subscriptions.get(sid)?.(); subscriptions.delete(sid); sessions.delete(sid); } });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0,'127.0.0.1',resolve); });
  return {
    url: `ws://127.0.0.1:${server.address().port}/${token}`,
    async close() { for (const ws of sockets.clients) ws.terminate(); await new Promise(resolve => server.close(resolve)); sockets.close(); },
  };
}
