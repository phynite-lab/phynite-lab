import { readFile, stat } from 'node:fs/promises';
import { toolManifestLimit, validateToolManifest } from '../lib/tools-sdk.ts';

const file = process.argv[2];
if (!file || process.argv.length !== 3) {
  console.error('Usage: node --experimental-strip-types scripts/validate-tool.mjs <manifest.json>');
  process.exitCode = 2;
} else {
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > toolManifestLimit) throw Error();
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(file));
    const result = validateToolManifest(source);
    if (!result.ok) {
      console.error(`Invalid manifest (${result.issue}). See docs/tools-sdk.md.`);
      process.exitCode = 1;
    } else {
      const { id, version, target, capability, inputs, outputs } = result.manifest;
      console.log(`Valid ${target} · ${capability} · ${id}@${version} · ${inputs[0].unit} → ${outputs[0].unit}`);
    }
  } catch {
    console.error('Expected a readable UTF-8 manifest file of at most 16 KiB.');
    process.exitCode = 2;
  }
}
