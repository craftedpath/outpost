import prepareCua from './prepare-cua.mjs';
import {prepareBrowserHarness} from './prepare-browser-harness.mjs';
export default async function beforePack(context) {
  await prepareCua(context);
  await prepareBrowserHarness({arch:({1:'x64',3:'arm64'})[context.arch]});
}
