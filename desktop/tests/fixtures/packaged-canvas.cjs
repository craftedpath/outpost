const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");

async function main() {
  const { createCanvasManager } = await import(pathToFileURL(process.argv[2]).href);
  const rootDir = await mkdtemp(join(tmpdir(), "orbit-packaged-canvas-"));
  try {
    const manager = createCanvasManager({ rootDir });
    const saved = await manager.save({
      id: "packaged-report",
      title: "Packaged report",
      source: `import { H1, Stack, Stat, BarChart } from "orbit/canvas";
        export default function Report() {
          return <Stack><H1>Packaged report</H1><Stat label="Clicks" value="30" />
            <BarChart categories={["Current", "Previous"]} series={[{ name: "Clicks", data: [30, 32] }]} />
          </Stack>;
        }`,
    });
    const loaded = await manager.load(saved.id);
    if (!loaded.bundle.includes("Packaged report") || loaded.bundle.length < 50_000) {
      throw new Error("Packaged Canvas did not produce a complete browser bundle.");
    }
    await manager.setState(saved.id, "period", "week");
    if ((await manager.load(saved.id)).state.period !== "week") throw new Error("Canvas state did not persist.");
    console.log("Packaged Canvas compiled, loaded, and persisted state.");
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
