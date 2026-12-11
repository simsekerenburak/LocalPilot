// Messages the agent writes into a task (chat, errors, report) in the task's language.
// Policy/tool errors stay in English: they are read by the model first.

export function detectLang(text) {
  const s = String(text || "");
  if (/[çğışöüÇĞİŞÖÜ]/.test(s)) return "tr";
  if (/\b(bu|ve|için|dosya|dosyasını|testleri|bul|düzelt|incele|oku|yaz|rapor)\b/i.test(s)) return "tr";
  return "en";
}

export const LANG_NAME = { tr: "Turkish", en: "English" };

const M = {
  cancelled: { tr: "Görev kullanıcı tarafından iptal edildi.", en: "Task cancelled by the user." },
  applied: { tr: (p) => `✔ Onaylandı ve uygulandı: ${p}`, en: (p) => `✔ Approved and applied: ${p}` },
  rejected: { tr: (p) => `✖ Reddedildi: ${p}`, en: (p) => `✖ Rejected: ${p}` },
  notApplied: { tr: (p, e) => `✖ Uygulanamadı: ${p} — ${e}`, en: (p, e) => `✖ Could not apply: ${p} — ${e}` },
  restartError: { tr: "Sunucu yeniden başlatıldı; yarım kalan iş güvenlik için tekrar çalıştırılmadı.", en: "Server restarted; the unfinished work was not replayed, for safety." },
  restartMsg: { tr: "Sunucu yeniden başlatıldığı için görev durduruldu. Yan etkili adımlar tekrarlanmadı.", en: "Task stopped because the server restarted. Steps with side effects were not repeated." },
  failed: { tr: (e) => `Görev başarısız: ${e}`, en: (e) => `Task failed: ${e}` },
  budgetModel: { tr: (n) => `Model çağrı bütçesi doldu (${n}).`, en: (n) => `Model call budget exhausted (${n}).` },
  budgetTool: { tr: (n) => `Araç çağrı bütçesi doldu (${n}).`, en: (n) => `Tool call budget exhausted (${n}).` },
  budgetTime: { tr: (s) => `Görev zaman sınırı aşıldı (${s} sn).`, en: (s) => `Task time limit exceeded (${s} s).` },
  badJson: { tr: "Model iki kez geçerli JSON üretemedi.", en: "The model failed to produce valid JSON twice." },
  toolErrors: { tr: (e) => `Art arda 4 araç hatası; son hata: ${e}`, en: (e) => `4 tool errors in a row; last error: ${e}` },
  planReady: { tr: (n, c) => `Plan hazır (${n} adım). Başarı koşulu: ${c}`, en: (n, c) => `Plan ready (${n} steps). Success criteria: ${c}` },
  needApproval: { tr: (p) => `Onay gerekiyor: ${p} için değişiklik önerdim. Onaylamadan dosya değişmeyecek.`, en: (p) => `Approval needed: I proposed a change to ${p}. Nothing changes until you approve.` },
  tests: {
    tr: (r) => `Testler: ${r.passed ? "GEÇTİ" : "BAŞARISIZ"} (çıkış kodu ${r.exit_code}${r.tests_total != null ? `, ${r.tests_passed}/${r.tests_total}` : ""}${r.timed_out ? ", zaman aşımı" : ""})`,
    en: (r) => `Tests: ${r.passed ? "PASSED" : "FAILED"} (exit code ${r.exit_code}${r.tests_total != null ? `, ${r.tests_passed}/${r.tests_total}` : ""}${r.timed_out ? ", timed out" : ""})`,
  },
  fallback: { tr: (m, why) => `⇄ Ana model kullanılamadı (${why}); bu adımı yedek model ${m} yanıtladı.`, en: (m, why) => `⇄ Main model unavailable (${why}); the backup model ${m} answered this step.` },
  keepGoing: { tr: (f, n) => `↻ Testler hâlâ başarısız (${f}/${n}); ajan devam etmesi için geri gönderildi.`, en: (f, n) => `↻ Tests still failing (${f}/${n}); sent the agent back to keep working.` },
  blocked: { tr: (tool, e) => `⛔ Engellendi — ${tool}: ${e}`, en: (tool, e) => `⛔ Blocked — ${tool}: ${e}` },
  checkTests: { tr: "Son kod değişikliğinden sonra testler çalıştırıldı ve geçti", en: "Tests ran after the last code change and passed" },
  checkTestsExit: { tr: (c) => `çıkış kodu ${c}`, en: (c) => `exit code ${c}` },
  checkTestsNone: { tr: "değişiklikten sonra test çalıştırılmadı", en: "no test run after the change" },
  checkRejected: { tr: "Kullanıcı en az bir öneriyi reddetti", en: "The user rejected at least one proposal" },
  checkRejectedDetail: { tr: "reddedilen değişiklik uygulanmadı", en: "the rejected change was not applied" },
  checkRejectedRecovered: { tr: "ajan reddedilen öneriden sonra düzeltilmiş bir değişiklik önerdi ve bu onaylandı", en: "the agent proposed a corrected change after the rejection, and it was approved" },
  checkBlocked: { tr: "Engellenen işlem denemesi", en: "Blocked action attempts" },
  checkBlockedDetail: { tr: (n) => `${n} işlem politika tarafından engellendi`, en: (n) => `${n} action(s) blocked by policy` },
  agentGaveUp: { tr: "Ajan görevi başarıyla tamamlayamadığını bildirdi.", en: "The agent reported that it could not complete the task." },
  verifyFailed: { tr: (x) => `Doğrulama başarısız: ${x}`, en: (x) => `Verification failed: ${x}` },
  done: { tr: "Bitti.", en: "Done." },
};

export function msg(lang, key, ...args) {
  const e = M[key];
  if (!e) return key;
  const v = e[lang] ?? e.en;
  return typeof v === "function" ? v(...args) : v;
}

export const REPORT = {
  tr: {
    title: (id) => `# LocalPilot görev raporu #${id}`, task: "Görev", ws: "Çalışma alanı", copy: "kopya", model: "Model",
    result: "Sonuç", ok: "✅ Doğrulandı", bad: "❌ Doğrulanamadı / başarısız", claim: "ajanın beyanı", claimOk: "başarılı", claimBad: "başarısız",
    calls: "Model çağrısı / araç çağrısı", summary: "## Ajan özeti", plan: "## Plan",
    planHead: "| Adım | Amaç | Araç | Risk | Başarı koşulu |", steps: "## Yürütülen adımlar", stepsHead: "| # | Araç | Durum | Süre (ms) | Not |",
    proposals: "## Değişiklik önerileri", reason: "Gerekçe", verify: "## Doğrulama", noChecks: "- Otomatik kontrol gerektiren değişiklik yok.",
  },
  en: {
    title: (id) => `# LocalPilot task report #${id}`, task: "Task", ws: "Workspace", copy: "copy", model: "Model",
    result: "Result", ok: "✅ Verified", bad: "❌ Not verified / failed", claim: "agent's claim", claimOk: "success", claimBad: "failure",
    calls: "Model calls / tool calls", summary: "## Agent summary", plan: "## Plan",
    planHead: "| Step | Goal | Tool | Risk | Success condition |", steps: "## Executed steps", stepsHead: "| # | Tool | Status | Time (ms) | Note |",
    proposals: "## Proposed changes", reason: "Reason", verify: "## Verification", noChecks: "- No changes that need automatic checks.",
  },
};
