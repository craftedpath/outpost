import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

test(
  "Project data creates a database, saves a row and previews a schedule binding",
  { skip: process.env.ORBIT_ELECTRON_TESTS !== "1" },
  async () => {
    const bundle = await build({
      stdin: {
        resolveDir: new URL("../src/", import.meta.url).pathname,
        loader: "jsx",
        contents: `
     import { createRoot } from "react-dom/client";
     import { ProjectWorkspace } from "./WorkspaceProviderViews";
     import { RoutineEditor } from "./RoutineEditor";
     import { normalizeRoutine } from "./routineSchedule";
     import "./styles.css"; import "./motion.css";
     const project={id:"a",name:"Studio",providerId:"orbitos"};
     const root=createRoot(document.getElementById("root"));
     let database,record;
     window.outpost={projectData:async({action,body})=>{
       if(action==="list") return {databases:database?[{...database,records_count:record?1:0,routines:[]}]:[]};
       if(action==="create")database={...body,id:"db",properties:body.properties.map(p=>({...p,key:"handle"})),layout:[{type:"properties",keys:["handle"]}]};
       if(action==="schema"||action==="create")return {database};
       if(action==="insert"){
         if(record)return {conflict:{existing_id:"row",message:"Duplicate"}};
         record={...body,id:"row",revision:1};
         return {record};
       }
       if(action==="show")return {record,events:[]};
       if(action==="query")return {records:record?[record]:[]};
       if(action==="profile")return {profile:null};
       if(action==="configure"){window.saved=body;return {profile:body,checkpoint:{revision:0}}}
     }};
     root.render(<ProjectWorkspace project={project} state={{projectDetails:{"orbitos:a":{tasks:[],modules:[],scopedDatabases:[]}},projectErrors:{},loadingProjects:{}}} onRefresh={()=>{}}/>);
     window.edit=()=>root.render(<section className="routines-page routines-page--editor"><RoutineEditor routine={normalizeRoutine({id:"r",name:"Weekly report",project,prompt:"Check creators"})} owner={{id:"agent"}} onChange={()=>{}} /></section>);
   `,
      },
      resolveExtensions: [".js", ".jsx", ".json"],
      bundle: true,
      write: false,
      jsx: "automatic",
      outdir: "out",
      loader: { ".woff2": "dataurl", ".svg": "dataurl", ".png": "dataurl" },
      define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
    });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 940, height: 760 }, reducedMotion: "reduce" });
      page.setDefaultTimeout(3200);
      const errors = [];
      page.on("pageerror", (e) => {
        errors.push(e.message);
        console.error(e.message);
      });
      await page.route("https://fixture.test/", (route) =>
        route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }),
      );
      await page.goto("https://fixture.test/");
      await page.addStyleTag({ content: bundle.outputFiles.find((f) => f.path.endsWith(".css")).text });
      await page.addScriptTag({ content: bundle.outputFiles.find((f) => f.path.endsWith(".js")).text });
      const click = (name) => page.getByRole("button", { name, exact: true }).click();
      await click("New database");
      await page.getByPlaceholder("Creator", { exact: true }).fill("Creator");
      await page.getByPlaceholder("Creators", { exact: true }).fill("Creators");
      await click("Add property");
      await page.getByLabel("Property name").fill("Handle");
      await click("Prevent duplicates by");
      await page.getByRole("option", { name: "Handle" }).click();
      await click("Create database");
      await click("New Creator");
      await page.getByLabel("Title", { exact: true }).fill("Synthetic");
      await page.getByLabel("Handle", { exact: true }).fill("@one");
      await click("Save");
      await page.getByRole("button", { name: "Synthetic", exact: true }).waitFor();
      await click("New Creator");
      await page.getByLabel("Title", { exact: true }).fill("Copy");
      await page.getByLabel("Handle", { exact: true }).fill("@one");
      await click("Save");
      await click("Open existing Creator");
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("input")).some((i) => i.value === "Synthetic"),
      );
      await page.locator('input[aria-label="Handle"]').waitFor();
      assert.equal(await page.getByLabel("Title", { exact: true }).inputValue(), "Synthetic");
      assert.equal(await page.getByLabel("Handle", { exact: true }).inputValue(), "@one");
      await page.evaluate(() => window.edit());
      await click("Set up tracking");
      await click("Creators access");
      await page.getByRole("option", { name: "Read", exact: true }).click();
      await click("Preview rows");
      await page.getByText("Synthetic", { exact: true }).waitFor();
      await click("Add setting");
      await page.getByLabel("Setting name").fill("Delay in days");
      await click("Setting type");
      await page.getByRole("option", { name: "Integer", exact: true }).click();
      await page.getByRole("spinbutton", { name: "Delay in days" }).fill("7");
      await click("Save tracking");
      await page.getByRole("status").filter({ hasText: "Saved for the next run." }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.saved.bindings), [{ database_id: "db", access: "read" }]);
      assert.deepEqual(await page.evaluate(() => Object.values(window.saved.settings)), [7]);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
