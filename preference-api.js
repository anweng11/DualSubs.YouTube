/* DualSubs YouTube API Settings Backend & Lightweight Local Panel (v1.6.15)
 * 1) Serves http://ytapi.panel/ over plain HTTP/1.1 (immune to Surge HTTP/2 MITM issues)
 * 2) Handles https://dualsubs.github.io/api/(get|set|delete) with strictly lowercase HTTP/2 headers
 * Both read & write the exact same $persistentStore["DualSubs"].API.Settings object.
 */
(function () {
  "use strict";

  const STORE_KEY = "DualSubs";
  const DEFAULT_API = {
    ApiMode: "Auto",
    UseGemini: false,
    GeminiKey: "",
    UseDeepSeek: false,
    DeepSeekKey: "",
    UseOpenAI: false,
    OpenAIKey: "",
    UseCustom: false,
    CustomKey: "",
    CustomUrl: "",
    CustomModel: "",
    UseCustom2: false,
    Custom2Key: "",
    Custom2Url: "",
    Custom2Model: "",
    UseGoogle: true,
  };

  function isRecord(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }

  function readRoot(key) {
    try {
      const raw = globalThis.$persistentStore?.read?.(key);
      if (!raw) return {};
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return isRecord(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeRoot(key, obj) {
    return Boolean(globalThis.$persistentStore?.write?.(JSON.stringify(obj), key));
  }

  function readApiSettings() {
    const root = readRoot(STORE_KEY);
    let s = root?.API?.Settings;
    if (typeof s === "string") {
      try { s = JSON.parse(s); } catch (_) { s = {}; }
    }
    return Object.assign({}, DEFAULT_API, isRecord(s) ? s : {});
  }

  function writeApiSettings(next) {
    const root = readRoot(STORE_KEY);
    if (!isRecord(root.API)) root.API = {};
    const clean = {
      ApiMode: ["Auto", "Gemini", "DeepSeek", "OpenAI", "Custom", "Custom2", "Google"].includes(next.ApiMode) ? next.ApiMode : "Auto",
      UseGemini: Boolean(next.UseGemini),
      GeminiKey: String(next.GeminiKey || "").trim(),
      UseDeepSeek: Boolean(next.UseDeepSeek),
      DeepSeekKey: String(next.DeepSeekKey || "").trim(),
      UseOpenAI: Boolean(next.UseOpenAI),
      OpenAIKey: String(next.OpenAIKey || "").trim(),
      UseCustom: Boolean(next.UseCustom),
      CustomKey: String(next.CustomKey || "").trim(),
      CustomUrl: String(next.CustomUrl || "").trim(),
      CustomModel: String(next.CustomModel || "").trim(),
      UseCustom2: Boolean(next.UseCustom2),
      Custom2Key: String(next.Custom2Key || "").trim(),
      Custom2Url: String(next.Custom2Url || "").trim(),
      Custom2Model: String(next.Custom2Model || "").trim(),
      UseGoogle: next.UseGoogle === undefined ? true : Boolean(next.UseGoogle),
    };
    root.API.Settings = clean;
    writeRoot(STORE_KEY, root);
    try { globalThis.$persistentStore?.write?.("{}", "DualSubs_ApiCD"); } catch (_) {}
    return clean;
  }

  function replyJson(status, data) {
    return $done({
      response: {
        status,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
        body: JSON.stringify(data),
      },
    });
  }

  function replyHtml(html) {
    return $done({
      response: {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        },
        body: html,
      },
    });
  }

  function validateParts(parts) {
    if (
      !parts.length ||
      !parts.every(
        (p) =>
          typeof p === "string" &&
          /^[a-zA-Z0-9_-]+$/.test(p) &&
          !["__proto__", "prototype", "constructor"].includes(p)
      )
    ) {
      throw new TypeError("Invalid key path");
    }
    return parts;
  }

  function getParent(root, parts, create) {
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      let next = cur[p];
      if (next === undefined) {
        if (!create) return undefined;
        next = {};
        cur[p] = next;
      } else if (typeof next === "string") {
        next = JSON.parse(next);
        cur[p] = next;
      }
      if (!isRecord(next) && !Array.isArray(next)) {
        throw new TypeError("Stored parent is not an object");
      }
      cur = next;
    }
    return cur;
  }

  function handlePreferencePanesApi(req, action) {
    if (req.method === "OPTIONS") return replyJson(200, { ok: true });
    if (req.method !== "POST") return replyJson(405, { error: "Use POST" });
    const body = typeof req.body === "string" ? req.body : "";
    let parts, valStr;
    try {
      const fields = body.split("&");
      if (fields.length !== 1) throw new TypeError("Send exactly one storage key");
      const sep = fields[0].indexOf("=");
      if (sep < 0) throw new TypeError("Expected @root.path=value");
      const key = decodeURIComponent(fields[0].slice(0, sep).replace(/\+/g, " "));
      valStr = decodeURIComponent(fields[0].slice(sep + 1).replace(/\+/g, " "));
      if (!key.startsWith("@")) throw new TypeError("Key must start with @");
      parts = validateParts(key.slice(1).split("."));
      if (parts.length < 2) throw new TypeError("Specify root and child path");
    } catch (e) {
      return replyJson(400, { error: e.message });
    }

    const storageKey = parts[0];
    const path = parts.slice(1);
    let val = valStr;
    if (action === "set") {
      try { val = JSON.parse(valStr); } catch (_) {}
    }
    try {
      const root = readRoot(storageKey);
      const parent = getParent(root, path, action === "set");
      const leaf = path[path.length - 1];
      if (action === "get") {
        const res = parent ? parent[leaf] : undefined;
        return res === undefined
          ? replyJson(404, { error: "Stored path does not exist" })
          : replyJson(200, res);
      }
      if (action === "set") {
        parent[leaf] = val;
      } else if (action === "delete" && parent) {
        delete parent[leaf];
      }
      if (!writeRoot(storageKey, root)) throw new Error("Storage write failed");
      if (action === "set") { try { globalThis.$persistentStore?.write?.("{}", "DualSubs_ApiCD"); } catch (_) {} }
      return replyJson(200, action === "set" ? { saved: true } : { deleted: true });
    } catch (e) {
      return replyJson(500, { error: e.message });
    }
  }

  function renderPanelHtml(initial) {
    const safeJson = JSON.stringify(initial).replace(/</g, "\\u003c");
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>YouTube 字幕翻译 API</title>
<style>
:root{--bg:#F6F6F4;--card:rgba(255,255,255,.72);--text:#111113;--muted:#6E6E73;--line:#DCDCD8;--accent:#B4791F;--glow:#F2C97A;--ok:#B4791F;--field:#ECECE9}
@media(prefers-color-scheme:dark){:root{--bg:#0B0B0D;--card:rgba(44,44,48,.60);--text:#F5F5F7;--muted:#98989F;--line:#303034;--accent:#E9B45C;--glow:#F3CB84;--ok:#E9B45C;--field:#2A2A2E}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;color:var(--text);font:15px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;padding:20px 16px calc(92px + env(safe-area-inset-bottom));background:radial-gradient(420px 220px at 88% -40px,color-mix(in srgb,var(--glow) 45%,transparent),transparent 70%),linear-gradient(180deg,#DCE5EB 0,var(--bg) 300px)}
@media(prefers-color-scheme:dark){body{background:radial-gradient(420px 220px at 88% -40px,color-mix(in srgb,var(--glow) 22%,transparent),transparent 70%),linear-gradient(180deg,#141A20 0,var(--bg) 300px)}}
.wrap{max-width:620px;margin:0 auto}
h1{font-size:26px;font-weight:600;margin:6px 0 6px;letter-spacing:-.02em}
.sub{color:var(--muted);font-size:13px;margin:0 0 14px}
.badge{display:inline-flex;align-items:center;gap:6px;padding:7px 13px;border-radius:999px;background:var(--card);backdrop-filter:blur(20px);box-shadow:inset 0 .5px 0 #fff,0 8px 24px #00000014;font-size:13px;margin-bottom:16px}
.dot{width:8px;height:8px;border-radius:50%;background:var(--accent)}
.sec{font-size:13px;color:var(--muted);margin:20px 0 7px 8px}
.card{background:var(--card);backdrop-filter:blur(24px);border-radius:26px;overflow:hidden;box-shadow:inset 0 .5px 0 #ffffffd9,0 12px 32px #00000012}
.row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;border-bottom:.5px solid var(--line);min-height:54px}
.row:last-child{border-bottom:0}
.col{flex-direction:column;align-items:stretch;gap:8px}
.lbl{font-weight:500}
.hint{font-size:12px;color:var(--muted)}
input[type=text],input[type=password],select{width:100%;padding:11px 13px;border:0;border-radius:14px;background:var(--field);color:var(--text);font:15px -apple-system,sans-serif;outline:none}
.keybox{display:flex;gap:8px;align-items:center}
.eye{flex:none;padding:9px 12px;border:0;border-radius:999px;background:var(--field);color:var(--muted);font-size:13px}
.sw{position:relative;width:51px;height:31px;flex:none}
.sw input{opacity:0;width:0;height:0}
.sl{position:absolute;inset:0;border-radius:31px;background:#78788055;transition:.2s}
.sl:before{content:"";position:absolute;width:27px;height:27px;left:2px;top:2px;border-radius:50%;background:#fff;box-shadow:0 1px 3px #0004;transition:.2s}
.sw input:checked+.sl{background:var(--ok)}
.sw input:checked+.sl:before{transform:translateX(20px)}
.bar{position:fixed;left:16px;right:16px;bottom:calc(12px + env(safe-area-inset-bottom));padding:8px;background:var(--card);backdrop-filter:blur(24px);border-radius:999px;box-shadow:inset 0 .5px 0 #ffffffd9,0 12px 32px #0000001f}
.bar-in{max-width:620px;margin:0 auto;display:flex;gap:10px}
.btn{flex:1;padding:13px;border:0;border-radius:999px;background:var(--glow);color:#111113;font-size:16px;font-weight:600}
.btn:active{opacity:.8}
.toast{position:fixed;left:50%;bottom:calc(88px + env(safe-area-inset-bottom));transform:translateX(-50%);background:#1c1c1eee;color:#fff;padding:9px 16px;border-radius:999px;font-size:13px;opacity:0;pointer-events:none;transition:.2s}
.toast.show{opacity:1}
</style>
</head>
<body>
<div class="wrap">
  <h1>🔑 YouTube 翻译 API <span style="font-size:13px;font-weight:500;color:var(--muted)">v1.6.33</span></h1>
  <p class="sub">模块其他配置均以 Surge 模块参数为准。这里只控制翻译 API：全部关闭时默认用 <b>Google 免费翻译</b>；打开哪家并填好密钥，就用哪家翻译。</p>
  <div class="badge"><span class="dot"></span><span id="status">检测中…</span></div>

  <div class="sec">Gemini（仅填密钥）</div>
  <div class="card">
    <div class="row"><div><div class="lbl">启用 Gemini</div><div class="hint">自动使用 gemini-3.5-flash-lite（503 自动切 2.5）</div></div><label class="sw"><input id="UseGemini" type="checkbox"><span class="sl"></span></label></div>
    <div class="row col"><div class="keybox"><input id="GeminiKey" type="password" autocomplete="off" spellcheck="false" placeholder="AIzaSy..."><button class="eye" type="button" data-for="GeminiKey">显示</button></div></div>
  </div>

  <div class="sec">DeepSeek（仅填密钥）</div>
  <div class="card">
    <div class="row"><div><div class="lbl">启用 DeepSeek</div><div class="hint">已内置官方地址与 deepseek-chat</div></div><label class="sw"><input id="UseDeepSeek" type="checkbox"><span class="sl"></span></label></div>
    <div class="row col"><div class="keybox"><input id="DeepSeekKey" type="password" autocomplete="off" spellcheck="false" placeholder="sk-..."><button class="eye" type="button" data-for="DeepSeekKey">显示</button></div></div>
  </div>

  <div class="sec">OpenAI（仅填密钥）</div>
  <div class="card">
    <div class="row"><div><div class="lbl">启用 OpenAI</div><div class="hint">已内置官方地址与 gpt-4o-mini</div></div><label class="sw"><input id="UseOpenAI" type="checkbox"><span class="sl"></span></label></div>
    <div class="row col"><div class="keybox"><input id="OpenAIKey" type="password" autocomplete="off" spellcheck="false" placeholder="sk-..."><button class="eye" type="button" data-for="OpenAIKey">显示</button></div></div>
  </div>

  <div class="sec">自定义中转站 1（Codex / OpenCode / MaaS）</div>
  <div class="card">
    <div class="row"><div><div class="lbl">启用自定义中转站 1</div><div class="hint">支持 /v1/chat/completions 与 /v1/responses</div></div><label class="sw"><input id="UseCustom" type="checkbox"><span class="sl"></span></label></div>
    <div class="row col"><div class="keybox"><input id="CustomKey" type="password" autocomplete="off" spellcheck="false" placeholder="中转站 1 密钥 sk-..."><button class="eye" type="button" data-for="CustomKey">显示</button></div></div>
    <div class="row col"><input id="CustomUrl" type="text" autocomplete="off" spellcheck="false" placeholder="接口地址：https://xxx.com/v1 或 .../v1/responses"></div>
    <div class="row col"><input id="CustomModel" type="text" autocomplete="off" spellcheck="false" placeholder="模型名（如 ling-3.2-air，留空默认 gpt-4o-mini）"></div>
  </div>

  <div class="sec">自定义中转站 2（第二个模型 / 中转）</div>
  <div class="card">
    <div class="row"><div><div class="lbl">启用自定义中转站 2</div><div class="hint">可独立存另一套模型或中转站，随时一键开关</div></div><label class="sw"><input id="UseCustom2" type="checkbox"><span class="sl"></span></label></div>
    <div class="row col"><div class="keybox"><input id="Custom2Key" type="password" autocomplete="off" spellcheck="false" placeholder="中转站 2 密钥 sk-..."><button class="eye" type="button" data-for="Custom2Key">显示</button></div></div>
    <div class="row col"><input id="Custom2Url" type="text" autocomplete="off" spellcheck="false" placeholder="接口地址：https://xxx.com/v1 或 .../v1/responses"></div>
    <div class="row col"><input id="Custom2Model" type="text" autocomplete="off" spellcheck="false" placeholder="模型名（如 deepseek-flash，留空默认 gpt-4o-mini）"></div>
  </div>

  <div class="sec">优先级与兜底</div>
  <div class="card">
    <div class="row col">
      <div class="lbl">同时开启多个 API 时的优先顺序</div>
      <select id="ApiMode">
        <option value="Auto">自动（Gemini → DeepSeek → OpenAI → 中转 1 → 中转 2）</option>
        <option value="Gemini">优先 Gemini</option>
        <option value="DeepSeek">优先 DeepSeek</option>
        <option value="OpenAI">优先 OpenAI</option>
        <option value="Custom">优先自定义中转站 1</option>
        <option value="Custom2">优先自定义中转站 2</option>
        <option value="Google">强制仅用 Google 免费翻译</option>
      </select>
    </div>
    <div class="row"><div><div class="lbl">API 失败时 Google 兜底</div><div class="hint">避免 503 或超时导致 YouTube 报错</div></div><label class="sw"><input id="UseGoogle" type="checkbox"><span class="sl"></span></label></div>
  </div>
</div>

<div class="bar"><div class="bar-in"><button id="saveBtn" class="btn" type="button">保存配置</button></div></div>
<div id="toast" class="toast"></div>

<script>
const state = ${safeJson};
const $ = id => document.getElementById(id);
const fields = ["ApiMode","UseGemini","GeminiKey","UseDeepSeek","DeepSeekKey","UseOpenAI","OpenAIKey","UseCustom","CustomKey","CustomUrl","CustomModel","UseCustom2","Custom2Key","Custom2Url","Custom2Model","UseGoogle"];

function fill(d){
  for(const k of fields){
    const el=$(k); if(!el)continue;
    if(el.type==="checkbox") el.checked=Boolean(d[k]);
    else el.value=d[k]??"";
  }
  updateStatus();
}

function readForm(){
  const d={};
  for(const k of fields){
    const el=$(k); if(!el)continue;
    d[k]=el.type==="checkbox"?el.checked:el.value.trim();
  }
  return d;
}

function updateStatus(){
  const d=readForm();
  const active=[];
  if(d.UseGemini&&d.GeminiKey) active.push("Gemini");
  if(d.UseDeepSeek&&d.DeepSeekKey) active.push("DeepSeek");
  if(d.UseOpenAI&&d.OpenAIKey) active.push("OpenAI");
  if(d.UseCustom&&d.CustomKey&&d.CustomUrl) active.push("中转1("+(d.CustomModel||"gpt-4o-mini")+")");
  if(d.UseCustom2&&d.Custom2Key&&d.Custom2Url) active.push("中转2("+(d.Custom2Model||"gpt-4o-mini")+")");
  if(d.ApiMode==="Google"||!active.length){
    $("status").textContent="当前生效：Google 默认翻译";
  }else{
    $("status").textContent="当前生效："+active.join(" → ")+(d.UseGoogle?"（失败兜底 Google）":"");
  }
}

let toastTimer;
function toast(msg){
  const t=$("toast"); t.textContent=msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.classList.remove("show"),2200);
}

async function save(){
  const btn=$("saveBtn"); btn.disabled=true; btn.textContent="保存中…";
  try{
    const res=await fetch("/api/save",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(readForm())});
    if(!res.ok) throw new Error("HTTP "+res.status);
    const saved=await res.json();
    fill(saved);
    toast("已保存到 Surge，立即生效");
  }catch(e){
    toast("保存失败："+e.message);
  }finally{
    btn.disabled=false; btn.textContent="保存配置";
  }
}

document.querySelectorAll(".eye").forEach(b=>b.onclick=()=>{
  const inp=$(b.dataset.for);
  const show=inp.type==="password";
  inp.type=show?"text":"password";
  b.textContent=show?"隐藏":"显示";
});
fields.forEach(k=>{const el=$(k);if(el)el.addEventListener("change",updateStatus);if(el)el.addEventListener("input",updateStatus);});
$("saveBtn").onclick=save;
fill(state);
</script>
</body>
</html>`;
  }

  const req = globalThis.$request || {};
  const url = String(req.url || "");

  // 1) Local HTTP/1.1 panel: http://ytapi.panel/...
  if (/^http:\/\/ytapi\.panel(?:\/|$)/i.test(url)) {
    const path = url.replace(/^http:\/\/ytapi\.panel/i, "").split("?")[0] || "/";
    if (path === "/api/state") {
      return replyJson(200, readApiSettings());
    }
    if (path === "/api/save" && req.method === "POST") {
      try {
        const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : {};
        return replyJson(200, writeApiSettings(body));
      } catch (e) {
        return replyJson(400, { error: e.message });
      }
    }
    return replyHtml(renderPanelHtml(readApiSettings()));
  }

  // 2) PreferencePanes API: https://dualsubs.github.io/api/(get|set|delete)
  const m = /^https:\/\/dualsubs\.github\.io\/api\/(get|set|delete)(?:\?.*)?$/i.exec(url);
  if (m) {
    return handlePreferencePanesApi(req, m[1].toLowerCase());
  }

  $done({});
})();
