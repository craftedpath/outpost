import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron } from "playwright";
import electronPath from "electron";
import {
  benchmarkData,
  startAdvancedBrowserBenchmark,
} from "./fixtures/advanced-browser.mjs";
import { skipElectron } from "./fixtures/electron-gate.mjs";

for (const seed of [7, 101, 108, 114])
  test(
    `advanced workflows are solvable through visible page controls, seed ${seed}`,
    { skip: skipElectron, timeout: 60000 },
    async () => {
      const data = benchmarkData(seed);
      const fixture = await startAdvancedBrowserBenchmark({ seed });
      const directory = await mkdtemp(join(tmpdir(), "orbit-advanced-ui-"));
      let application;
      try {
        await writeFile(
          join(directory, "main.cjs"),
          `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>{const w=new BrowserWindow({show:false});w.loadURL(${JSON.stringify(fixture.origin + "/queue")})});`,
        );
        application = await _electron.launch({
          executablePath: electronPath,
          args: [
            join(directory, "main.cjs"),
            `--user-data-dir=${directory}/profile`,
          ],
        });
        const p = await application.firstWindow();
        p.on("pageerror", (e) => console.error(e.message));
        const fill = (name, value) =>
          p.getByLabel(name, { exact: true }).fill(value);
        const click = (name) =>
          p.getByRole("button", { name, exact: true }).click();
        const select = (name, value) =>
          p.getByLabel(name, { exact: true }).selectOption({ label: value });
        const saved = async (action, path) => {
          await Promise.all([
            p.waitForResponse(
              (r) =>
                r.url().endsWith("/api/" + path) &&
                r.request().method() === "POST",
            ),
            action(),
          ]);
        };
        await fill("Search requests", `Cedar ${seed}`);
        await click("Search");
        await click(`Open Cedar ${seed}`);
        await select("Owner", data.owner);
        await select("Priority", "Urgent");
        await fill("Due date", data.queueDue);
        await fill("Notes", "Compare invoices before closing");
        await saved(() => click("Save request"), "queue");
        await click(`Open Cedar ${seed}`);
        await fill(
          "Notes",
          "Compare invoices before closing\nCredit confirmed by finance",
        );
        await saved(() => click("Save request"), "queue");
        await click(`Open Cedar ${seed}`);
        await select("Status", "Resolved");
        await saved(() => click("Save request"), "queue");
        await p.reload();
        assert.equal(fixture.tasks[0].grade(fixture.state()), true);
        await p.goto(fixture.origin + "/purchase");
        await click("New purchase request");
        await fill("Request name", `Studio refresh ${seed}`);
        await fill("Cost center", "OPS-42");
        await click("Continue to items");
        for (const [name, quantity] of [
          ["Monitor arm", String(data.arms)],
          ["USB hub", String(data.hubs)],
          ["Desk lamp", "1"],
        ]) {
          await select("Product", name);
          await fill("Quantity", quantity);
          await saved(() => click("Add line item"), "draft");
        }
        await saved(() => click("Remove Desk lamp"), "draft");
        await click("Continue to approval");
        await p.getByText("Approval rules", { exact: true }).click();
        await select("Approver", data.approver);
        await select("Delivery", data.delivery);
        await fill("Required date", data.purchaseDue);
        await click("Review request");
        assert.equal(
          await p.locator("output").innerText(),
          `Total: $${data.total}`,
        );
        await saved(() => click("Submit request"), "purchase");
        await p.reload();
        assert.equal(fixture.tasks[1].grade(fixture.state()), true);
        await p.goto(fixture.origin + "/reconcile");
        assert.match(
          await p.frameLocator("iframe").locator("main").innerText(),
          /Duplicate charge/,
        );
        await p.getByLabel("Paid A-17", { exact: true }).check();
        await p.getByLabel("Paid B-22", { exact: true }).check();
        await fill("Paid total", String(data.paidA + data.paidB));
        await fill("Exception reference", "A-18");
        await saved(() => click("Save reconciliation"), "reconcile");
        await p.reload();
        assert.equal(fixture.tasks[2].grade(fixture.state()), true);
        await p.goto(fixture.origin + "/policy");
        for (const name of [
          "Current travel policy",
          "Archived travel policy",
          "US regional amendment",
        ]) {
          await p.getByRole("link", { name, exact: true }).click();
          assert.ok((await p.locator("main").innerText()).length > 100);
          await p.getByRole("link", { name: "Back to policy library" }).click();
        }
        await fill(
          "Hotel limit",
          String(data.bookingDate >= "2026-11-01" ? data.usHotel : data.hotel),
        );
        await fill("Receipt threshold", String(data.receipt));
        await fill(
          "Approval lead days",
          String(data.bookingDate >= "2026-11-01" ? data.usDays : data.days),
        );
        await fill("Policy version", "2026-10");
        await fill("Source paths", "/policy/current /policy/us");
        await saved(() => click("Save worksheet"), "policy");
        await p.reload();
        assert.equal(fixture.tasks[3].grade(fixture.state()), true);
      } finally {
        await application?.close();
        await fixture.close();
        await rm(directory, { recursive: true, force: true });
      }
    },
  );
