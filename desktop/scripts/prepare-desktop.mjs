import prepareCua from './prepare-cua.mjs';
import {prepareDictation} from './prepare-dictation.mjs';
import {prepareBrowserHarness} from './prepare-browser-harness.mjs';
export default async function beforePack(context) {
  await prepareCua(context);
  const arch = ({1:'x64',3:'arm64'})[context.arch];
  await prepareDictation({arch});
  await prepareBrowserHarness({arch});
}
