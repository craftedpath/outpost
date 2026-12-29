import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { branchConversation, branchSource, canBranchFromMessage } from '../src/conversationBranch.js';
import { openParkedChat, archiveParkedChat } from '../src/chatArchive.js';
import { createWorkMessage, updateWorkTranscript } from '../src/workTranscript.js';
import { forkOutpostSession, outpostSessionDir, promptWithHistory } from '../electron/ai/pi-session.mjs';
const conversation = () => ({id:'bot', name:'Outpost', chatTitle:'Original',status:'idle',threadId:'source-session',model:'claude-sonnet',providerId:'anthropic',reasoningEffort:'high',messageQueue:[{text:'queued'}],messages:[{id:'u1',author:'user',text:'First question'},{id:'a1',author:'bot',text:'First answer'},{id:'u2',author:'user',text:'Later question'},{id:'a2',author:'bot',text:'Later answer'}]});
test('branch preserves source, cuts off later turns and resets execution state', () => {
 const source=conversation(); const before=structuredClone(source);
 const branch=branchConversation(source,'a1',{id:'fork'});
 assert.deepEqual(source,before);
 assert.deepEqual(branch.messages.map(m=>m.text),['First question','First answer']);
 assert.equal(branch.threadId,null); assert.deepEqual(branch.messageQueue,[]);
 assert.equal(branch.model,'claude-sonnet');
 assert.equal(branch.providerId,'anthropic');
 assert.equal(branch.previousChats[0].model,'claude-sonnet');
 assert.equal(branch.chatTitle,'Branch · Original');
 assert.equal(branch.branchOrigin.branchMessageId,branch.messages.at(-1).id);
 assert.deepEqual(branch.previousChats[0].messages,source.messages);
 branch.messages[0].text='changed'; assert.equal(source.messages[0].text,'First question');
});
test('source link survives switching, serialization, archive and nested branching', () => {
 let branch=branchConversation(conversation(),'a1',{id:'fork'});
 const original=openParkedChat(branch,'fork',{id:'saved-branch'});
 assert.equal(original.branchOrigin,null); assert.equal(original.messages.length,4);
 branch=openParkedChat(JSON.parse(JSON.stringify(original)),'saved-branch',{id:'saved-original'});
 assert.equal(branchSource(branch).id,'saved-original');
 branch=archiveParkedChat(branch,'saved-original');
 assert.equal(branchSource(branch).archived,true);
 const nested=branchConversation(branch,branch.messages.at(-1).id,{id:'nested'});
 assert.equal(branchSource(nested).id,'nested');
 assert.equal(nested.previousChats[0].branchOrigin.messageId,'a1');
});
test('only completed nonempty assistant responses in idle chats can branch', () => {
 const source=conversation();
 assert.equal(canBranchFromMessage(source,source.messages[1]),true);
 for (const status of ['working','needs-input']) assert.equal(canBranchFromMessage({...source,status},source.messages[1]),false);
 assert.equal(canBranchFromMessage(source,source.messages[0]),false);
 assert.equal(canBranchFromMessage(source,{author:'bot',text:''}),false);
 assert.equal(canBranchFromMessage(source,{author:'bot',work:{status:'failed',items:[{type:'message',text:'partial'}]}}),false);
 assert.equal(branchConversation(source,'missing',{id:'fork'}),source);
});
test('checkpoint persists and legacy branch includes all visible history', () => {
 const checkpoint={threadId:'source',entryId:'entry'};
 const bot=updateWorkTranscript({messages:[createWorkMessage('run')]},{type:'run.completed',runId:'run',finalResponse:'Visible answer',sessionCheckpoint:checkpoint});
 assert.deepEqual(bot.messages[0].work.sessionCheckpoint,checkpoint);
 const messages=[...Array.from({length:50},(_,i)=>({author:'user',text:`Question ${i}`})),bot.messages[0]];
 const request={branchOrigin:{},messages,prompt:'Continue differently'};
 const prompt=promptWithHistory(request,false);
 assert.match(prompt,/Question 0\n/); assert.match(prompt,/Visible answer/);
 assert.equal(promptWithHistory(request,true),'Continue differently');
});
test('native branch copies selected path and leaves source file untouched', async () => {
 const directory=await mkdtemp(join(tmpdir(),'orbit-native-fork-'));
 try {
 const manager=SessionManager.create(directory,outpostSessionDir(directory));
 manager.appendMessage({role:'user',content:'First question',timestamp:1});
 const entryId=manager.appendMessage({role:'assistant',content:[{type:'text',text:'First answer'}],timestamp:2});
 manager.appendMessage({role:'user',content:'Later secret',timestamp:3});
 manager.appendMessage({role:'assistant',content:[{type:'text',text:'Later answer'}],timestamp:4});
 const threadId=manager.getSessionFile();const before=await readFile(threadId,'utf8');
 const fork=await forkOutpostSession(directory,{threadId,entryId},directory);
 assert.notEqual(fork.getSessionFile(),threadId);
 const forkText=await readFile(fork.getSessionFile(),'utf8');
 assert.match(forkText,/First answer/);assert.doesNotMatch(forkText,/Later secret|Later answer/);
 fork.appendMessage({role:'user',content:'Different direction',timestamp:5});
 assert.equal(await readFile(threadId,'utf8'),before);
 await assert.rejects(forkOutpostSession(directory,{threadId,entryId:'missing'},directory),/no longer available/);
 } finally {await rm(directory,{recursive:true,force:true});}
});
