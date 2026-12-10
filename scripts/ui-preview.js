// DEV ONLY: serves the UI with the scripted TEST adapter so the screens can be checked
// without a model key. The UI shows a "TEST ADAPTÖRÜ — not AI" banner in this mode.
// Never use this for the demo video.
import path from "node:path";
import { openDb } from "../src/db.js";
import { Agent } from "../src/agent.js";
import { createModel } from "../src/model.js";
import { createServer } from "../src/server.js";
import { ROOT, tmpDir, plan, act } from "../test/helpers.js";

const script = [
  JSON.stringify({ plan: [
    { id: "S1", goal: "Dosyaları listele", tool: "list_files", risk: "read", success: "stats.py ve testler görülür" },
    { id: "S2", goal: "Testleri çalıştır", tool: "run_tests", risk: "exec", success: "hata mesajı alınır" },
    { id: "S3", goal: "stats.py oku", tool: "read_file", risk: "read", success: "median kodu görülür" },
    { id: "S4", goal: "Düzeltme öner", tool: "propose_edit", risk: "write", success: "diff onaylanır" },
    { id: "S5", goal: "Testleri tekrar çalıştır", tool: "run_tests", risk: "exec", success: "6/6 test geçer" },
  ], success_criteria: "Tüm testler geçer", assumptions: [] }),
  act("list_files", {}, "Önce proje yapısına bakıyorum."),
  act("run_tests", {}, "Mevcut test durumunu görmek için testleri çalıştırıyorum."),
  act("read_file", { path: "stats.py" }, "median fonksiyonunu inceliyorum."),
  act("propose_edit", { path: "stats.py", find: "ordered[mid] + ordered[mid + 1]", replace: "ordered[mid - 1] + ordered[mid]", reason: "Çift uzunlukta ortadaki iki eleman mid-1 ve mid olmalı." }, "Hata çift uzunluklu listede yanlış indeks."),
  act("run_tests", {}, "Değişiklikten sonra testleri tekrar çalıştırıyorum."),
  act("finish", { summary: "median() çift uzunluklu listelerde yanlış indeks kullanıyordu; düzeltildi ve 6/6 test geçti.", success: true }),
];
const dataDir = tmpDir("lp-preview-");
const db = openDb(path.join(dataDir, "p.db"));
const model = createModel("scripted", { script });
const agent = new Agent({ db, modelFactory: () => model, dataDir, workspacesDir: path.join(ROOT, "demo-workspaces") });
const server = createServer({ agent, db, publicDir: path.join(ROOT, "public"), modelInfo: () => ({ model: model.name, real_model: false, model_configured: true }) });
const port = Number(process.env.PORT || 7699);
server.listen(port, "127.0.0.1", () => console.log(`preview http://127.0.0.1:${port}`));
