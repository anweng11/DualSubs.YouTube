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
    VendorOrder: "Gemini,DeepSeek,OpenAI,Custom,Custom2,Google",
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

  const ORDER_MODES = ["Gemini", "DeepSeek", "OpenAI", "Custom", "Custom2", "Google"];
  function cleanOrder(v) {
    const list = Array.isArray(v) ? v : String(v || "").split(",");
    const out = [];
    for (const m of list) {
      const mode = String(m || "").trim();
      if (ORDER_MODES.includes(mode) && !out.includes(mode)) out.push(mode);
    }
    for (const mode of ORDER_MODES) if (!out.includes(mode)) out.push(mode);
    return out.join(",");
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
      VendorOrder: cleanOrder(next.VendorOrder === undefined ? readApiSettings().VendorOrder : next.VendorOrder),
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
    const safeJson = JSON.stringify(initial).replace(/</g, "\u003c");
    return `<!doctype html>
<html lang="zh-Hans"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark"><title>ytapi.panel</title>
<style>
:root{
  --canvas:#F6F6F4; --well:#ECECE9; --hairline:#DCDCD8;
  --ink:#111113; --ink2:#6E6E73; --ink3:#B4B4B9;
  --tint:#B4791F; --glow:#F2C97A; --mist:#DCE5EB;
  --glass:rgba(255,255,255,.72); --glass-clear:rgba(255,255,255,.50);
  --rim:rgba(255,255,255,.8); --shadow:0 10px 30px rgba(17,17,19,.07);
  --seg-sel:#FFFFFF; --mist-a:rgba(220,229,235,.9); --glow-a:rgba(242,201,122,.34);
  --error:#C2452D; --success:#3F7D58;
}
@media (prefers-color-scheme:dark){
  :root{
    --canvas:#0B0B0D; --well:#2A2A2E; --hairline:#303034;
    --ink:#F5F5F7; --ink2:#98989F; --ink3:#4A4A50;
    --tint:#E9B45C; --glow:#F3CB84; --mist:#141A20;
    --glass:rgba(44,44,48,.60); --glass-clear:rgba(44,44,48,.40);
    --rim:rgba(255,255,255,.18); --shadow:none;
    --seg-sel:#3A3A3E; --mist-a:rgba(20,26,32,.9); --glow-a:rgba(243,203,132,.17);
  }
}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html{scroll-behavior:smooth}
body{
  margin:0;background:var(--canvas);color:var(--ink);
  font-family:-apple-system,"SF Pro Text","PingFang SC",system-ui,sans-serif;
  font-size:17px;line-height:1.4;
  padding-bottom:max(env(safe-area-inset-bottom,0px),var(--bottom-padding,0px));
}
/* Quiet atmosphere: mist over top 330px + one amber glow top-right */
.atmosphere{position:fixed;inset:0;pointer-events:none;z-index:0;
  background:
    radial-gradient(250px 250px at 92% 85px, var(--glow-a), rgba(242,201,122,0) 100%),
    linear-gradient(to bottom, var(--mist-a), rgba(220,229,235,0) 330px);
}
main{position:relative;z-index:1;max-width:560px;margin:0 auto;padding:14px 16px 132px}
@media(min-width:700px){main{padding-top:28px}}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;padding:0}
button:active{opacity:.7;transform:scale(.97)}
:focus-visible{outline:2px solid var(--tint);outline-offset:2px;border-radius:8px}
svg{display:block;flex:none}

/* Toolbar */
.toolbar{display:flex;align-items:center;justify-content:space-between;margin-bottom:22px}
.pill{display:flex;align-items:center;gap:7px;height:44px;padding:0 14px;border-radius:9999px;
  background:var(--glass);backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);
  border:.5px solid var(--rim);box-shadow:var(--shadow);font-size:16px;font-weight:600}
.pill svg{color:var(--tint)}
.circle{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;
  background:var(--glass);backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);
  border:.5px solid var(--rim);box-shadow:var(--shadow);color:var(--ink)}

h1{font-size:34px;font-weight:700;line-height:1.15;margin:0}
.lede{font-size:15px;color:var(--ink2);margin:6px 0 0}
.view{display:none}
.view.on{display:block;animation:rise .3s ease both}
@keyframes rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){.view.on{animation:none}html{scroll-behavior:auto}}

.label{font-size:15px;font-weight:600;color:var(--ink2);margin:22px 0 8px 18px}
.panel{background:var(--glass);backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);
  border:.5px solid var(--rim);border-radius:26px;box-shadow:var(--shadow);padding:4px 0;overflow:hidden}
.panel.pad{padding:18px}
.row{display:flex;align-items:center;gap:12px;width:100%;min-height:54px;padding:8px 18px;text-align:left;position:relative}
.row.tall{min-height:66px}
.row + .row::before,.field + .field::before,.row + .field::before,.field + .row::before{
  content:"";position:absolute;top:0;left:60px;right:0;height:.5px;background:var(--hairline)}
.field[hidden] + .field::before,.field[hidden] + .row::before{display:none}
.row .ic{width:30px;display:grid;place-items:center;color:var(--ink2)}
.row .tx{flex:1;min-width:0}
.row .t{font-size:17px}
.row .s{font-size:15px;color:var(--ink2);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row .v{font-size:17px;color:var(--ink2);font-variant-numeric:tabular-nums;text-align:right;max-width:55%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row .chev{color:var(--ink3)}
.row .check{color:var(--tint);visibility:hidden}
.row.sel .t{font-weight:600}
.row.sel .s{color:var(--tint)}
.row.sel .ic{color:var(--tint)}
.row.sel .check{visibility:visible}

/* Enable single-row panel */
.enable{margin-top:20px;border-radius:24px;min-height:72px}
.enable .ic{color:var(--tint)}
.enable .t{font-weight:600}
.switch{width:51px;height:31px;border-radius:9999px;background:var(--well);position:relative;flex:none;transition:background .25s}
.switch::after{content:"";position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;
  background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.18);transition:transform .25s}
.switch[aria-checked="true"]{background:var(--tint)}
.switch[aria-checked="true"]::after{transform:translateX(20px)}

/* Fields */
.field{position:relative;padding:12px 18px 14px 60px}
.field label{display:block;font-size:15px;font-weight:600;color:var(--ink2);margin-bottom:4px}
.field .inwrap{display:flex;align-items:center;gap:8px}
.field input{flex:1;min-width:0;border:0;background:none;color:var(--ink);font:inherit;font-size:17px;padding:6px 0;caret-color:var(--tint)}
.field input::placeholder{color:var(--ink3)}
.field input:focus{outline:none}
.field input:disabled{color:var(--ink3)}
.eye{width:36px;height:36px;display:grid;place-items:center;color:var(--ink2);border-radius:50%}
.hint{font-size:15px;color:var(--ink2);margin:8px 18px 0}
.hint b{font-weight:600;color:var(--ink)}

/* Primary */
.savebar{margin-top:26px}
.primary{width:100%;height:50px;border-radius:9999px;background:var(--glow);color:#111113;
  font-size:17px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:8px;
  border:.5px solid var(--rim);box-shadow:var(--shadow)}
.primary:disabled{background:var(--well);color:var(--ink3);box-shadow:none;cursor:default}
.primary:disabled:active{opacity:1;transform:none}
.savenote{text-align:center;font-size:15px;color:var(--ink2);margin:10px 0 0;min-height:21px}
.savenote.ok{color:var(--success);font-weight:600}

/* Floating capsule tab bar + detached circle */
.tabwrap{position:fixed;left:0;right:0;z-index:5;display:flex;justify-content:center;gap:10px;padding:0 20px;
  bottom:calc(20px + max(env(safe-area-inset-bottom,0px),var(--bottom-padding,0px)))}
.tabbar{position:relative;display:flex;height:62px;border-radius:9999px;padding:4px;
  background:var(--glass);backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);
  border:.5px solid var(--rim);box-shadow:var(--shadow)}
.tab{position:relative;z-index:1;width:86px;border-radius:9999px;display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:2px;font-size:10px;font-weight:600;color:var(--ink)}
.tab.sel{color:var(--tint)}
.tabpill{position:absolute;top:4px;bottom:4px;width:86px;border-radius:9999px;background:var(--well);
  transition:transform .25s ease}
.fab{width:62px;height:62px;border-radius:50%;display:grid;place-items:center;color:var(--ink);
  background:var(--glass);backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);
  border:.5px solid var(--rim);box-shadow:var(--shadow)}

/* Sheet */
.scrim{position:fixed;inset:0;z-index:10;background:rgba(17,17,19,.28);opacity:0;pointer-events:none;transition:opacity .25s}
.scrim.on{opacity:1;pointer-events:auto}
.sheet{position:fixed;left:16px;right:16px;top:50%;z-index:11;max-width:528px;margin:0 auto;
  background:none;border:0;border-radius:28px;box-shadow:none;
  padding:0;
  transform:translateY(-50%) scale(.96);opacity:0;visibility:hidden;transition:transform .25s ease,opacity .25s ease,visibility 0s .25s}
.sheet.on{transform:translateY(-50%) scale(1);opacity:1;visibility:visible;transition:transform .25s ease,opacity .25s ease}
.scrim{position:fixed;inset:0;z-index:10;background:rgba(0,0,0,.28);opacity:0;visibility:hidden;transition:opacity .3s,visibility 0s .3s}
.scrim.on{opacity:1;visibility:visible;transition:opacity .3s}
.sheet{max-height:86dvh;overflow-y:auto;-webkit-overflow-scrolling:touch}
.sheet .sheet-in{padding:0}
.grabzone{padding:2px 0 6px;touch-action:none;cursor:grab}
.mrow{cursor:pointer}
.grabber{width:36px;height:5px;border-radius:9999px;background:var(--ink3);margin:0 auto 14px}
.sheet h2{font-size:17px;font-weight:600;margin:0 18px 6px}
.sheet .sub{font-size:15px;color:var(--ink2);margin:0 18px 10px}

/* Models / guide views */
.mnote{font-size:15px;color:var(--ink2);margin:10px 18px 0}
.steps{counter-reset:step}
.step{display:flex;gap:12px;padding:14px 18px;position:relative}
.step + .step::before{content:"";position:absolute;top:0;left:60px;right:0;height:.5px;background:var(--hairline)}
.step .n{width:30px;text-align:center;font-size:17px;font-weight:600;color:var(--ink2);font-variant-numeric:tabular-nums}
.step .t{font-weight:600}
.step .s{font-size:15px;color:var(--ink2);margin-top:2px}
.toast{position:fixed;left:50%;z-index:12;transform:translate(-50%,16px);opacity:0;pointer-events:none;
  bottom:calc(96px + max(env(safe-area-inset-bottom,0px),var(--bottom-padding,0px)));
  display:flex;align-items:center;gap:8px;height:44px;padding:0 18px;border-radius:9999px;
  background:var(--glass);backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);
  border:.5px solid var(--rim);box-shadow:var(--shadow);font-size:15px;font-weight:600;transition:.3s;white-space:nowrap}
.toast.on{opacity:1;transform:translate(-50%,0)}
.toast svg{color:var(--tint)}

.sw{position:relative;width:51px;height:31px;flex:none;display:inline-block}
.sw input{opacity:0;width:0;height:0;position:absolute}
.sl{position:absolute;inset:0;border-radius:9999px;background:var(--well);transition:.25s}
.sl:before{content:"";position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.18);transition:transform .25s}
.sw input:checked+.sl{background:var(--tint)}
.sw input:checked+.sl:before{transform:translateX(20px)}
select{width:100%;border:0;background:none;color:var(--ink);font:inherit;font-size:17px;padding:6px 0;outline:none}
section{scroll-margin-top:16px}
.ver{display:inline-block;font-size:14px;color:var(--ink2);font-weight:500;vertical-align:middle;margin-left:6px;letter-spacing:0}

/* Priority pills: wrap + iOS jiggle edit mode */
.pills{display:flex;flex-wrap:wrap;gap:12px 8px;padding:10px 2px 8px}
.pillbtn{position:relative;flex:none;height:44px;padding:0 18px;border-radius:9999px;background:var(--well);color:var(--ink);font-size:16px;font-weight:500;white-space:nowrap;transition:background .2s;touch-action:pan-y;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.pillbtn.sel{background:#F2C97A;color:#111113;font-weight:600}
.pillbtn .xbadge{position:absolute;top:-7px;right:-5px;width:21px;height:21px;border-radius:50%;background:#8E8E93;color:#fff;font-size:14px;line-height:20px;text-align:center;font-weight:600;box-shadow:0 1px 4px #0004;opacity:0;transform:scale(.5);pointer-events:none;transition:opacity .15s,transform .15s;z-index:6}
.pills.wiggling .pillbtn:not([data-mode="Auto"]) .xbadge{opacity:1;transform:scale(1);pointer-events:auto}
.pills.wiggling .pillbtn:not([data-mode="Auto"]){animation:wiggle .16s ease-in-out infinite alternate;touch-action:none}
.pills.wiggling .pillbtn:nth-child(even):not([data-mode="Auto"]){animation-delay:.08s}
@keyframes wiggle{from{transform:rotate(-1.8deg)}to{transform:rotate(1.8deg)}}
.pillbtn.flipping{animation:none!important}
.pillbtn.dragging{animation:none!important;z-index:9;box-shadow:0 12px 26px #0004;opacity:.96}

[id^="card-"] .field{display:none}
#sheetBody [id^="card-"] .field{display:block}
</style></head>
<body><div class="atmosphere"></div>
<main id="top">
  <div class="toolbar">
    <div class="pill"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="5"/></svg>ytapi.panel</div>
    <button class="circle" id="testBtn" aria-label="测试">⚡️</button>
  </div>
  <section class="view on" id="view-settings">
    <h1>翻译接口 <span class="ver">v1.7.7</span></h1>
    <p class="lede">选择服务商，填入密钥后保存，字幕会按这里的设置翻译。</p>
    <div class="panel enable"><div class="row tall" style="min-height:72px">
      <span class="ic">✓</span><span class="tx"><span class="t">当前生效</span><div class="s" id="status">检测中…</div></span>
    </div></div>
    <div class="label">服务商优先级</div>
    <div class="pills" id="vendorPanel"><button class="pillbtn vendor" type="button" data-mode="Auto">Auto</button><button class="pillbtn vendor" type="button" data-mode="Gemini">Gemini<span class="xbadge" aria-hidden="true">×</span></button><button class="pillbtn vendor" type="button" data-mode="DeepSeek">DeepSeek<span class="xbadge" aria-hidden="true">×</span></button><button class="pillbtn vendor" type="button" data-mode="OpenAI">OpenAI<span class="xbadge" aria-hidden="true">×</span></button><button class="pillbtn vendor" type="button" data-mode="Custom">中转1<span class="xbadge" aria-hidden="true">×</span></button><button class="pillbtn vendor" type="button" data-mode="Custom2">中转2<span class="xbadge" aria-hidden="true">×</span></button><button class="pillbtn vendor" type="button" data-mode="Google">Google<span class="xbadge" aria-hidden="true">×</span></button></div>
    <input id="ApiMode" type="hidden" value="Auto"><input id="VendorOrder" type="hidden" value="">
    
    <div class="label" id="label-Gemini">Gemini（仅填密钥）</div>
    <div class="panel" id="card-Gemini">
      <div class="row tall"><span class="ic">●</span><span class="tx"><span class="t">启用 Gemini</span><div class="s">自动使用 gemini-3.5-flash-lite（503 自动切 2.5）</div></span><label class="sw"><input id="UseGemini" type="checkbox"><span class="sl"></span></label></div>
      <div class="field"><label>API Key</label><div class="inwrap"><input id="GeminiKey" type="password" autocomplete="off" spellcheck="false" placeholder="AIzaSy..."><button class="eye" type="button" data-for="GeminiKey" aria-label="显示或隐藏"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3.2"/></svg></button></div></div>
      
    </div>
    
    <div class="label" id="label-DeepSeek">DeepSeek（仅填密钥）</div>
    <div class="panel" id="card-DeepSeek">
      <div class="row tall"><span class="ic">●</span><span class="tx"><span class="t">启用 DeepSeek</span><div class="s">已内置官方地址与 deepseek-chat</div></span><label class="sw"><input id="UseDeepSeek" type="checkbox"><span class="sl"></span></label></div>
      <div class="field"><label>API Key</label><div class="inwrap"><input id="DeepSeekKey" type="password" autocomplete="off" spellcheck="false" placeholder="sk-..."><button class="eye" type="button" data-for="DeepSeekKey" aria-label="显示或隐藏"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3.2"/></svg></button></div></div>
      
    </div>
    
    <div class="label" id="label-OpenAI">OpenAI（仅填密钥）</div>
    <div class="panel" id="card-OpenAI">
      <div class="row tall"><span class="ic">●</span><span class="tx"><span class="t">启用 OpenAI</span><div class="s">已内置官方地址与 gpt-4o-mini</div></span><label class="sw"><input id="UseOpenAI" type="checkbox"><span class="sl"></span></label></div>
      <div class="field"><label>API Key</label><div class="inwrap"><input id="OpenAIKey" type="password" autocomplete="off" spellcheck="false" placeholder="sk-..."><button class="eye" type="button" data-for="OpenAIKey" aria-label="显示或隐藏"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3.2"/></svg></button></div></div>
      
    </div>
    
    <div class="label" id="label-Custom">自定义中转站 1</div>
    <div class="panel" id="card-Custom">
      <div class="row tall"><span class="ic">●</span><span class="tx"><span class="t" id="title-Custom">启用 自定义中转站 1</span><div class="s">支持 /v1/chat/completions 与 /v1/responses</div></span><label class="sw"><input id="UseCustom" type="checkbox"><span class="sl"></span></label></div>
      <div class="field"><label>API Key</label><div class="inwrap"><input id="CustomKey" type="password" autocomplete="off" spellcheck="false" placeholder="中转站 1 密钥 sk-..."><button class="eye" type="button" data-for="CustomKey" aria-label="显示或隐藏"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3.2"/></svg></button></div></div>
      <div class="field"><label>接口地址</label><div class="inwrap"><input id="CustomUrl" type="text" autocomplete="off" spellcheck="false" placeholder="https://xxx.com/v1 或 .../v1/responses"></div></div>
    </div>
    
    <div class="label" id="label-Custom2">自定义中转站 2</div>
    <div class="panel" id="card-Custom2">
      <div class="row tall"><span class="ic">●</span><span class="tx"><span class="t" id="title-Custom2">启用 自定义中转站 2</span><div class="s">可独立存另一套模型或中转站</div></span><label class="sw"><input id="UseCustom2" type="checkbox"><span class="sl"></span></label></div>
      <div class="field"><label>API Key</label><div class="inwrap"><input id="Custom2Key" type="password" autocomplete="off" spellcheck="false" placeholder="中转站 2 密钥 sk-..."><button class="eye" type="button" data-for="Custom2Key" aria-label="显示或隐藏"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3.2"/></svg></button></div></div>
      <div class="field"><label>接口地址</label><div class="inwrap"><input id="Custom2Url" type="text" autocomplete="off" spellcheck="false" placeholder="https://xxx.com/v1 或 .../v1/responses"></div></div>
    </div>
  <div class="savebar"><button class="primary" id="saveBtn" type="button">保存</button><p class="savenote" id="saveNote">保存到 Surge，立即生效</p></div>
  </section>
  <section class="view" id="view-models">
    <h1>模型</h1>
    <p class="lede">各服务商使用的模型。</p>
    <div class="label">内置模型</div>
    <div class="panel">
      <div class="row tall mrow" data-provider="Gemini"><span class="ic">●</span><span class="tx"><span class="t">Gemini</span><div class="s">gemini-3.5-flash-lite（503 自动切 2.5）</div></span></div>
      <div class="row tall mrow" data-provider="DeepSeek"><span class="ic">●</span><span class="tx"><span class="t">DeepSeek</span><div class="s">deepseek-chat</div></span></div>
      <div class="row tall mrow" data-provider="OpenAI"><span class="ic">●</span><span class="tx"><span class="t">OpenAI</span><div class="s">gpt-4o-mini</div></span></div>
    </div>
    <div class="label">自定义中转站 1</div>
    <div class="panel"><div class="row tall mrow" data-provider="Custom"><span class="ic">●</span><span class="tx"><span class="t">中转站 1 设置</span><div class="s">密钥与接口地址</div></span></div></div>
    <div class="panel"><div class="field"><label>模型名称</label><div class="inwrap"><input id="CustomModel" type="text" autocomplete="off" spellcheck="false" placeholder="如 ling-3.2-air，留空默认 gpt-4o-mini"></div></div></div>
    <div class="label">自定义中转站 2</div>
    <div class="panel"><div class="row tall mrow" data-provider="Custom2"><span class="ic">●</span><span class="tx"><span class="t">中转站 2 设置</span><div class="s">密钥与接口地址</div></span></div></div>
    <div class="panel"><div class="field"><label>模型名称</label><div class="inwrap"><input id="Custom2Model" type="text" autocomplete="off" spellcheck="false" placeholder="如 deepseek-flash，留空默认 gpt-4o-mini"></div></div></div>
    <div class="label">优先级与兜底</div>
    <div class="panel">
      <div class="row tall"><span class="ic">●</span><span class="tx"><span class="t">API 失败时 Google 兜底</span><div class="s">避免 503 或超时导致 YouTube 报错</div></span><label class="sw"><input id="UseGoogle" type="checkbox"><span class="sl"></span></label></div>
    </div>
    <p class="hint">全部关闭时默认用 <b>Google 免费翻译</b>；打开哪家并填好密钥，就用哪家翻译。</p>
  </section>
  <section class="view" id="view-guide">
    <h1>说明</h1>
    <div class="label">使用步骤</div>
    <div class="panel steps">
      <div class="step"><span class="n">1</span><span><span class="t">选服务商</span><div class="s">Google 免费且无需密钥；其余服务商需要自己的 API Key。</div></span></div>
      <div class="step"><span class="n">2</span><span><span class="t">填密钥、选模型</span><div class="s">密钥只保存在本机。Custom 还需要填接口地址和模型名称。</div></span></div>
      <div class="step"><span class="n">3</span><span><span class="t">保存后打开视频</span><div class="s">回到 YouTube 播放带字幕的视频，双语字幕会自动出现。</div></span></div>
    </div>
  </section>
</main>
<div class="scrim" id="scrim"></div>
<div class="sheet" id="providerSheet" role="dialog" aria-label="服务商设置">
  <div class="sheet-in"><div id="sheetBody"></div></div>
</div>
<nav class="tabwrap" aria-label="主导航">
  <div class="tabbar"><span class="tabpill" id="tabpill"></span>
    <button class="tab sel" data-view="settings">设置</button>
    <button class="tab" data-view="models">模型</button>
    <button class="tab" data-view="guide">说明</button>
  </div>
  <button class="fab" id="fabBtn" aria-label="测试连接">⚡️</button>
</nav>
<div id="toast" class="toast" role="status"></div>
<script>
const state = ${safeJson};
const $ = id => document.getElementById(id);
const fields = ["ApiMode","VendorOrder","UseGemini","GeminiKey","UseDeepSeek","DeepSeekKey","UseOpenAI","OpenAIKey","UseCustom","CustomKey","CustomUrl","CustomModel","UseCustom2","Custom2Key","Custom2Url","Custom2Model","UseGoogle"];
function syncVendors(){document.querySelectorAll(".vendor").forEach(b=>{const on=b.dataset.mode===$("ApiMode").value;b.classList.toggle("sel",on);});}
function currentOrder(){return [...document.querySelectorAll("#vendorPanel .vendor")].map(b=>b.dataset.mode).filter(m=>m!=="Auto").join(",");}
function applyOrder(v){const wrap=$("vendorPanel");if(!wrap)return;const want=[...new Set(String(v||"").split(",").map(x=>x.trim()).filter(Boolean))];const btns=[...wrap.querySelectorAll(".vendor")];const auto=btns.find(b=>b.dataset.mode==="Auto");if(auto)wrap.appendChild(auto);for(const m of want){const b=btns.find(x=>x.dataset.mode===m);if(b)wrap.appendChild(b);}for(const b of btns)if(b.parentNode===wrap&&b!==auto&&!want.includes(b.dataset.mode))wrap.appendChild(b);const vo=$("VendorOrder");if(vo)vo.value=currentOrder();}
function fill(d){for(const k of fields){const el=$(k);if(!el)continue;if(el.type==="checkbox")el.checked=Boolean(d[k]);else el.value=d[k]??"";}applyOrder((d.ApiMode&&d.ApiMode!=="Auto"?d.ApiMode+",":"")+(d.VendorOrder||""));sortCards();syncVendors();updateStatus();}
function readForm(){const vo=$("VendorOrder");if(vo)vo.value=currentOrder();const d={};for(const k of fields){const el=$(k);if(!el)continue;d[k]=el.type==="checkbox"?el.checked:el.value.trim();}return d;}
function shortModel(m){m=String(m||"").trim();if(!m)return"";const names={deepseek:"DeepSeek",gemini:"Gemini",gpt:"GPT",ling:"ling",openai:"OpenAI",claude:"Claude",qwen:"Qwen",glm:"GLM"};const base=m.split("/").pop();const x=base.match(/^([a-zA-Z]+)[-_ ]?[vV]?(\d+(?:\.\d+)?[a-zA-Z]?)/);if(x&&/\d/.test(x[2]))return (names[x[1].toLowerCase()]||x[1])+"-"+x[2].toLowerCase();const y=base.match(/([a-zA-Z]+)[^a-zA-Z0-9]*[vV]?(\d+(?:\.\d+)?[a-zA-Z]?)/);if(y)return (names[y[1].toLowerCase()]||y[1])+"-"+y[2].toLowerCase();const z=base.match(/^([a-zA-Z]+)/);return z?(names[z[1].toLowerCase()]||z[1]):base;}
function modelName(m){m=String(m||"").trim();if(!m)return"";const names={deepseek:"DeepSeek",gemini:"Gemini",gpt:"GPT",ling:"ling",openai:"OpenAI",claude:"Claude",qwen:"Qwen",glm:"GLM"};const base=m.split("/").pop();const z=base.match(/^([a-zA-Z]+)/);return z?(names[z[1].toLowerCase()]||z[1]):base;}
const cardKeys=[["Gemini","GeminiKey"],["DeepSeek","DeepSeekKey"],["OpenAI","OpenAIKey"],["Custom","CustomKey"],["Custom2","Custom2Key"]];
function syncCards(){for(const [name,key] of cardKeys){const card=$("card-"+name),label=$("label-"+name);if(!card)continue;if(label&&(name==="Custom"||name==="Custom2")){const mf=$(name+"Model");const mv=mf?mf.value.trim():"";label.textContent=mv?modelName(mv):(name==="Custom"?"自定义中转站 1":"自定义中转站 2");const ttl=$("title-"+name);if(ttl)ttl.textContent="启用 "+(mv?mv:(name==="Custom"?"自定义中转站 1":"自定义中转站 2"));}const has=Boolean($(key)&&$(key).value.trim());if(label)label.style.display=has?"":"none";if(card.parentNode===$("sheetBody"))card.style.display="";else if(!has&&card.contains(document.activeElement))card.style.display="";else card.style.display=has?"":"none";}}
function sortCards(){const bar=document.querySelector(".savebar");if(!bar)return;const order=[...document.querySelectorAll("#vendorPanel .vendor")].map(b=>b.dataset.mode).filter(m=>cardKeys.some(c=>c[0]===m));for(const name of order){const label=$("label-"+name),card=$("card-"+name);if(label)bar.parentNode.insertBefore(label,bar);if(card&&card.parentNode!==$("sheetBody"))bar.parentNode.insertBefore(card,bar);}}
function updateStatus(){
  const d=readForm();const active=[];
  const byMode={Gemini:()=>d.UseGemini&&d.GeminiKey?shortModel("gemini-3.5-flash-lite"):"",DeepSeek:()=>d.UseDeepSeek&&d.DeepSeekKey?shortModel("deepseek-chat"):"",OpenAI:()=>d.UseOpenAI&&d.OpenAIKey?shortModel("gpt-4o-mini"):"",Custom:()=>d.UseCustom&&d.CustomKey&&d.CustomUrl?shortModel(d.CustomModel||"gpt-4o-mini"):"",Custom2:()=>d.UseCustom2&&d.Custom2Key&&d.Custom2Url?shortModel(d.Custom2Model||"gpt-4o-mini"):""};
  const seq=[...new Set([d.ApiMode,...currentOrder().split(",")])];for(const m of seq){const f=byMode[m];const v=f?f():"";if(v)active.push(v);}
  $("status").textContent=(d.ApiMode==="Google"||!active.length)?"Google 默认翻译":active.join(" → ")+(d.UseGoogle?"（失败兜底 Google）":"");
  syncVendors();syncCards();
}
let toastTimer;
function toast(msg){const t=$("toast");t.textContent=msg;t.classList.add("on");clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove("on"),2200);}
function test(){updateStatus();toast($("status").textContent);}
async function autoSaveOrder(msg){
  try{
    const res=await fetch("/api/order",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({VendorOrder:currentOrder(),ApiMode:$("ApiMode").value})});
    if(!res.ok)throw new Error("HTTP "+res.status);
    const d=await res.json();const vo=$("VendorOrder");if(vo&&d.VendorOrder)vo.value=d.VendorOrder;
    toast(msg||"排序已保存");
  }catch(e){toast("排序保存失败："+e.message);}
}
async function save(){
  const btn=$("saveBtn");btn.disabled=true;btn.textContent="保存中…";
  try{
    const res=await fetch("/api/save",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(readForm())});
    if(!res.ok)throw new Error("HTTP "+res.status);
    fill(await res.json());toast("已保存到 Surge，立即生效");
  }catch(e){toast("保存失败："+e.message);}
  finally{btn.disabled=false;btn.textContent="保存";}
}
const EYE='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3.2"/></svg>',EYESLASH='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c6 0 9.5 6 9.5 6a17.6 17.6 0 0 1-3.3 3.7M6.6 7.3A16.9 16.9 0 0 0 2.5 12S6 18 12 18c1.5 0 2.9-.4 4.1-1"/><path d="M9.9 9.9a3.2 3.2 0 0 0 4.2 4.2"/></svg>';
document.querySelectorAll(".eye").forEach(b=>b.onclick=()=>{const i=$(b.dataset.for);const show=i.type==="password";i.type=show?"text":"password";b.innerHTML=show?EYESLASH:EYE;});

(function(){
 const wrap=$("vendorPanel");
 let timer=null,drag=null,editing=false,suppress=false,moved=false;
 let sx=0,sy=0,dx=0,dy=0;
 function setEditing(on){editing=on;wrap.classList.toggle("wiggling",on);}
 function commitFirst(){
   const first=wrap.querySelector('.vendor:not([data-mode="Auto"])');
   if(first)$("ApiMode").value=first.dataset.mode;
   const vo=$("VendorOrder");if(vo)vo.value=currentOrder();
   sortCards();updateStatus();autoSaveOrder();
 }
 function endDrag(){
   if(!drag)return;
   drag.classList.remove("dragging");drag.style.transform="";
   drag=null;suppress=true;setTimeout(()=>suppress=false,350);
   if(moved)commitFirst();
 }
 function flip(mutate){
   const items=[...wrap.querySelectorAll(".vendor:not(.dragging)")];
   const before=new Map(items.map(el=>[el,el.getBoundingClientRect()]));
   mutate();
   items.forEach(el=>{
     const b=before.get(el),a=el.getBoundingClientRect();
     const fx=b.left-a.left,fy=b.top-a.top;
     if(fx||fy){el.classList.add("flipping");el.style.transition="none";el.style.transform="translate("+fx+"px,"+fy+"px)";
       requestAnimationFrame(()=>{el.style.transition="transform .22s ease";el.style.transform="";
         setTimeout(()=>{el.style.transition="";el.classList.remove("flipping");},240);});}
   });
 }
 function maybeReorder(x,y){
   const sibs=[...wrap.querySelectorAll('.vendor:not(.dragging):not([data-mode="Auto"])')];
   for(const sib of sibs){
     const r=sib.getBoundingClientRect();
     if(x<r.left||x>r.right||y<r.top||y>r.bottom)continue;
     const after=(y>r.top+r.height/2)||(Math.abs(y-(r.top+r.height/2))<r.height/2&&x>r.left+r.width/2);
     const ref=after?sib.nextSibling:sib;
     if(ref===drag||ref===drag.nextSibling)return;
     flip(()=>wrap.insertBefore(drag,ref));sortCards();
     sx=x-dx;sy=y-dy;
     return;
   }
 }
 wrap.querySelectorAll(".vendor").forEach(b=>{
  const badge=b.querySelector(".xbadge");
  if(badge){badge.addEventListener("touchstart",e=>{e.stopPropagation();},{passive:true});
    badge.addEventListener("click",e=>{e.stopPropagation();e.preventDefault();suppress=true;setTimeout(()=>suppress=false,350);setEditing(false);});}
  b.addEventListener("click",e=>{
    if(suppress||editing){e.preventDefault();return;}
    $("ApiMode").value=b.dataset.mode;
    if(b.dataset.mode!=="Auto"){const auto=wrap.querySelector('[data-mode="Auto"]');wrap.insertBefore(b,auto?auto.nextSibling:wrap.firstChild);}
    const vo=$("VendorOrder");if(vo)vo.value=currentOrder();
    sortCards();updateStatus();autoSaveOrder(b.dataset.mode==="Auto"?"已切 Auto 并保存":"已设为优先并保存");
  });
  b.addEventListener("touchstart",e=>{
    if(b.dataset.mode==="Auto")return;
    if(e.target.classList.contains("xbadge"))return;
    const t=e.touches[0];sx=t.clientX;sy=t.clientY;dx=0;dy=0;moved=false;
    if(editing){drag=b;b.classList.add("dragging");return;}
    timer=setTimeout(()=>{
      setEditing(true);drag=b;b.classList.add("dragging");
      if(navigator.vibrate)navigator.vibrate(10);
    },450);
  },{passive:true});
  b.addEventListener("touchmove",e=>{
    const t=e.touches[0];
    if(!drag){if(Math.hypot(t.clientX-sx,t.clientY-sy)>10)clearTimeout(timer);return;}
    e.preventDefault();moved=true;dx=t.clientX-sx;dy=t.clientY-sy;
    drag.style.transform="translate("+dx+"px,"+dy+"px) scale(1.07)";
    maybeReorder(t.clientX,t.clientY);
  },{passive:false});
  const done=()=>{clearTimeout(timer);if(drag)endDrag();};
  b.addEventListener("touchend",done);
  b.addEventListener("touchcancel",done);
 });
 document.addEventListener("touchstart",e=>{
   if(editing&&!wrap.contains(e.target))setEditing(false);
 },{passive:true});
 document.addEventListener("click",e=>{
   if(editing&&!wrap.contains(e.target))setEditing(false);
 });
})();

function switchView(name){
  document.querySelectorAll(".view").forEach(v=>v.classList.toggle("on",v.id==="view-"+name));
  document.querySelectorAll(".tab").forEach((x,i)=>{const on=x.dataset.view===name;x.classList.toggle("sel",on);if(on)$("tabpill").style.transform="translateX("+(i*86)+"px)";});
  window.scrollTo(0,0);
}
document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>switchView(b.dataset.view));
const sheet=$("providerSheet"),scrim=$("scrim");let sheetCard=null,sheetHome=null;
function openProvider(name){const card=$("card-"+name);if(!card)return;closeSheet(true);sheetCard=card;sheetHome=card.parentNode;$("sheetBody").appendChild(card);syncCards();sheet.classList.add("on");scrim.classList.add("on");}
function closeSheet(keep){if(sheetCard&&sheetHome)sheetHome.appendChild(sheetCard);sheetCard=null;sheetHome=null;sortCards();syncCards();if(!keep){sheet.classList.remove("on");scrim.classList.remove("on");sheet.style.transform="";}}
scrim.onclick=()=>closeSheet();
document.querySelectorAll(".mrow").forEach(r=>r.onclick=()=>openProvider(r.dataset.provider));
for(const [name] of cardKeys){const card=$("card-"+name);if(card){card.style.cursor="pointer";card.addEventListener("click",e=>{if(card.parentNode===$("sheetBody"))return;if(e.target.closest("input,button,label,.eye,.sw"))return;openProvider(name);});}}
fields.forEach(k=>{const el=$(k);if(el){el.addEventListener("change",updateStatus);el.addEventListener("input",updateStatus);}});
document.addEventListener("focusout",()=>setTimeout(syncCards,0));
$("saveBtn").onclick=save;$("testBtn").onclick=test;$("fabBtn").onclick=test;
fill(state);
</script></body></html>`;
  }

  const req = globalThis.$request || {};
  const url = String(req.url || "");

  // 1) Local HTTP/1.1 panel: http://ytapi.panel/...
  if (/^http:\/\/ytapi\.panel(?:\/|$)/i.test(url)) {
    const path = url.replace(/^http:\/\/ytapi\.panel/i, "").split("?")[0] || "/";
    if (path === "/api/state") {
      return replyJson(200, readApiSettings());
    }
    if (path === "/api/order" && req.method === "POST") {
      try {
        const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : {};
        const cur = readApiSettings();
        cur.VendorOrder = body.VendorOrder;
        if (body.ApiMode !== undefined) cur.ApiMode = body.ApiMode;
        return replyJson(200, writeApiSettings(cur));
      } catch (e) {
        return replyJson(400, { error: e.message });
      }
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
