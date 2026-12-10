const os = require("os");
const path = require("path");
const fs = require("fs");

const BES_CLOUD_URL = "https://bes-cloud.burakeren.workers.dev";
const BES_AGENT_KEY = process.env.BES_AGENT_KEY || "<REDACTED>";
const AGENT_NAME = "pc-agent";
const PING_INTERVAL_MS = 10 * 1000;

// FAZ23: PC actiktayken Cloud, sohbet cevabini once burada calisan Ollama'ya deniyor
// (bonus, PC kapaliyken/Ollama calismiyorsa Cloud otomatik kendi modeline dusuyor).
const OLLAMA_URL = "http://localhost:11434";
const OLLAMA_MODEL = "llama3.2:3b";

// FAZ10: izin verilen klasörler (allowlist). BEŞ sadece bunların icini gorebilir.
const ALLOWED_FOLDERS = {
	Desktop: path.join(os.homedir(), "Desktop"),
	Documents: path.join(os.homedir(), "Documents"),
	Downloads: path.join(os.homedir(), "Downloads"),
};

async function ping() {
	const time = new Date().toLocaleTimeString("tr-TR");
	try {
		const res = await fetch(`${BES_CLOUD_URL}/agent/ping`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-BES-Key": BES_AGENT_KEY,
			},
			body: JSON.stringify({
				agent_name: AGENT_NAME,
				info: `${process.platform} - node ${process.version}`,
			}),
		});
		if (res.status === 401) {
			console.log(`[${time}] Anahtar hatali. BES_AGENT_KEY'i kontrol et.`);
			return;
		}
		console.log(`[${time}] Ping gonderildi. BES Cloud'a bagli.`);
	} catch (err) {
		console.log(`[${time}] Ping basarisiz: ${err.message}`);
	}
}

function listAllowedFolders() {
	return Object.keys(ALLOWED_FOLDERS);
}

function listFolder(folderName, subpath) {
	const base = ALLOWED_FOLDERS[folderName];
	if (!base) {
		throw new Error(`Izin verilmeyen klasor: ${folderName}`);
	}
	const cleanSubpath = String(subpath || "").replace(/^[/\\]+/, "");
	if (cleanSubpath.split(/[/\\]/).includes("..")) {
		throw new Error("Gecersiz yol (.. kullanilamaz).");
	}
	const fullPath = path.join(base, cleanSubpath);
	const resolvedBase = path.resolve(base);
	const resolvedFull = path.resolve(fullPath);
	if (resolvedFull !== resolvedBase && !resolvedFull.startsWith(resolvedBase + path.sep)) {
		throw new Error("Izin verilen klasorun disina cikilamaz.");
	}
	const dirents = fs.readdirSync(resolvedFull, { withFileTypes: true });
	const entries = dirents.map((entry) => {
		const entryPath = path.join(resolvedFull, entry.name);
		let size = null;
		let modified_at = null;
		try {
			const stat = fs.statSync(entryPath);
			size = entry.isDirectory() ? null : stat.size;
			modified_at = stat.mtime.toISOString();
		} catch (err) {
			// erisim hatasi olursa boyut/tarih bos gecilir
		}
		return { name: entry.name, is_dir: entry.isDirectory(), size, modified_at };
	});
	return { folder: folderName, subpath: cleanSubpath, entries };
}

const SEARCH_SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build", "__pycache__"]);

function searchFiles(keywords, limit) {
	const results = [];
	const lowerKeywords = keywords.map((k) => k.toLowerCase()).filter(Boolean);
	if (!lowerKeywords.length) return results;

	function walk(dir, folderName) {
		if (results.length >= limit) return;
		let entries;
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch (err) {
			return;
		}
		for (const entry of entries) {
			if (results.length >= limit) return;
			if (entry.isDirectory()) {
				if (SEARCH_SKIP_DIRS.has(entry.name)) continue;
				walk(path.join(dir, entry.name), folderName);
			} else {
				const nameLower = entry.name.toLowerCase();
				if (lowerKeywords.some((kw) => nameLower.includes(kw))) {
					const fullPath = path.join(dir, entry.name);
					let size = null;
					let modified_at = null;
					try {
						const stat = fs.statSync(fullPath);
						size = stat.size;
						modified_at = stat.mtime.toISOString();
					} catch (err) {
						// erisim hatasi olursa bos gecilir
					}
					const base = ALLOWED_FOLDERS[folderName];
					const relPath = path.relative(base, fullPath).split(path.sep).join("/");
					results.push({ folder: folderName, path: relPath, name: entry.name, size, modified_at });
				}
			}
		}
	}

	for (const folderName of Object.keys(ALLOWED_FOLDERS)) {
		walk(ALLOWED_FOLDERS[folderName], folderName);
	}
	return results;
}

async function downloadFileToPC(fileId, name, folder) {
	const targetFolder = ALLOWED_FOLDERS[folder] || ALLOWED_FOLDERS.Desktop;
	const downloadDir = path.join(targetFolder, "BES Indirilenler");
	if (!fs.existsSync(downloadDir)) {
		fs.mkdirSync(downloadDir, { recursive: true });
	}
	const res = await fetch(`${BES_CLOUD_URL}/files/${fileId}`, {
		headers: { "X-BES-Key": BES_AGENT_KEY },
	});
	if (!res.ok) {
		throw new Error(`Dosya indirilemedi (HTTP ${res.status})`);
	}
	const arrayBuffer = await res.arrayBuffer();
	const buffer = Buffer.from(arrayBuffer);
	const safeName = String(name || "dosya").replace(/[\\/:*?"<>|]/g, "_");
	const destPath = path.join(downloadDir, safeName);
	fs.writeFileSync(destPath, buffer);
	return { saved_path: destPath, folder: folder || "Desktop", size: buffer.length };
}

async function callOllamaChat(messages) {
	const res = await fetch(`${OLLAMA_URL}/api/chat`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ model: OLLAMA_MODEL, messages, stream: false }),
	});
	if (!res.ok) {
		throw new Error(`Ollama HTTP ${res.status}`);
	}
	const data = await res.json();
	const reply = data?.message?.content;
	if (!reply) {
		throw new Error("Ollama bos cevap dondu.");
	}
	return reply;
}

async function executeCommand(cmd) {
	const time = new Date().toLocaleTimeString("tr-TR");
	let status = "done";
	let result;
	try {
		if (cmd.command_type === "system_info") {
			result = {
				hostname: os.hostname(),
				platform: process.platform,
				node_version: process.version,
				uptime_seconds: Math.round(process.uptime()),
			};
		} else if (cmd.command_type === "list_allowed_folders") {
			result = { folders: listAllowedFolders() };
		} else if (cmd.command_type === "list_folder") {
			const folderName = cmd.payload?.folder;
			const subpath = cmd.payload?.subpath || "";
			result = listFolder(folderName, subpath);
		} else if (cmd.command_type === "search_files") {
			const keywords = Array.isArray(cmd.payload?.keywords) ? cmd.payload.keywords : [];
			const limit = Number.isInteger(cmd.payload?.limit) ? cmd.payload.limit : 20;
			result = { matches: searchFiles(keywords, limit) };
		} else if (cmd.command_type === "ollama_chat") {
			const messages = Array.isArray(cmd.payload?.messages) ? cmd.payload.messages : [];
			const reply = await callOllamaChat(messages);
			result = { reply };
		} else if (cmd.command_type === "download_file") {
			const fileId = cmd.payload?.file_id;
			const name = cmd.payload?.name;
			const folder = cmd.payload?.folder || "Desktop";
			if (!fileId) {
				throw new Error("file_id eksik.");
			}
			result = await downloadFileToPC(fileId, name, folder);
		} else {
			status = "error";
			result = { error: `Bilinmeyen komut turu: ${cmd.command_type}` };
		}
	} catch (err) {
		status = "error";
		result = { error: String(err.message || err) };
	}

	console.log(`[${time}] Komut calistirildi: ${cmd.command_type} (#${cmd.id}) -> ${status}`);

	try {
		await fetch(`${BES_CLOUD_URL}/agent/commands/${cmd.id}/result`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-BES-Key": BES_AGENT_KEY,
			},
			body: JSON.stringify({ status, result }),
		});
	} catch (err) {
		console.log(`[${time}] Sonuc gonderilemedi: ${err.message}`);
	}
}

async function checkCommands() {
	try {
		const res = await fetch(`${BES_CLOUD_URL}/agent/commands`, {
			headers: { "X-BES-Key": BES_AGENT_KEY },
		});
		if (!res.ok) return;
		const data = await res.json();
		for (const cmd of data.commands || []) {
			await executeCommand(cmd);
		}
	} catch (err) {
		// sessizce gec, bir sonraki turda tekrar denenir
	}
}

async function tick() {
	await ping();
	await checkCommands();
}

console.log(`BES PC Ajani baslatildi. (${AGENT_NAME})`);
console.log(`Izin verilen klasorler: ${listAllowedFolders().join(", ")}`);
console.log(`Her ${PING_INTERVAL_MS / 1000} saniyede bir BES Cloud'a haber veriliyor ve bekleyen komutlar kontrol ediliyor. Durdurmak icin Ctrl+C.`);
tick();
setInterval(tick, PING_INTERVAL_MS);
