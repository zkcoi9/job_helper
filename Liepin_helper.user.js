// ==UserScript==
// @name         猎聘海投助手
// @namespace    local.liepin
// @version      0.5.2
// @description  猎聘新版双栏职位页助手：排除猎头（含匿名公司代招职位），点开左侧列表卡片后自动打招呼（猎聘自动发送招呼语）。筛选沿用页面自带筛选器。
// @match        https://www.liepin.com/zhaopin/*
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  "use strict";

  /* ==================================================================
   * 一、可调参数
   * ================================================================== */
  const CONFIG = {
    // 每个职位间隔（毫秒）
    interval: 3500,
    // 点开卡片后等右侧详情出现的最长时间
    waitDetail: 6000,
    // 点完打招呼后等聊天窗出现的最长时间
    waitChatWindow: 8000,
    // 单次会话最多打招呼多少个
    maxPerSession: 20,
  };

  /* ==================================================================
   * 二、猎头判定
   * ================================================================== */
  const HEADHUNTER_TAGS = ["广告", "猎头", "推广", "置顶", "付费", "品牌推广"];
  const HEADHUNTER_COMPANY_KW = [
    "猎头", "人力资源", "人才", "顾问", "外包", "劳务", "派遣",
    "hire", "科锐", "万宝盛华", "中智", "外企德科", "蓝聘", "锐仕",
  ];
  const AVOID_BTN = ["举报", "收藏", "分享", "不合适", "查看反馈", "取消", "关闭"];
  // 打招呼按钮文案（新版双栏在右侧详情里，旧版在 hover 浮层里）
  const GREET_RE = /聊一聊|立即沟通|打个招呼|打招呼|沟通一下|马上沟通|立即聊/;

  /* ==================================================================
   * 三、基础工具
   * ================================================================== */
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const txt = (el, n) =>
    ((el && (el.innerText || el.textContent)) || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, n || 200);

  function isVisible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return true;
    return !!el.offsetParent;
  }

  async function waitFor(fn, timeout, step) {
    const t0 = Date.now();
    const to = timeout || 8000;
    while (Date.now() - t0 < to) {
      let v = null;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      await sleep(step || 250);
    }
    return null;
  }

  function pickText(card, selectors, n) {
    for (const s of selectors) {
      const el = card.querySelector(s);
      if (el) {
        const t = txt(el, n || 60);
        if (t) return t;
      }
    }
    return "";
  }

  /* ==================================================================
   * 四、页面识别
   * ================================================================== */
  function isListPage() {
    return /\/zhaopin\//.test(location.pathname) || !!discoverCards().els.length;
  }

  /* ==================================================================
   * 五、日志 / UI
   * ================================================================== */
  function log(msg, level) {
    const box = document.getElementById("lph_log");
    const line = `[${new Date().toLocaleTimeString()}] ${msg}`;
    if (box) {
      const d = document.createElement("div");
      d.style.cssText =
        "padding:3px 8px;font-size:12px;line-height:1.6;border-bottom:1px solid #f0f0f0;word-break:break-all;" +
        (level === "err" ? "color:#c0392b;"
          : level === "ok" ? "color:#1a7f37;"
          : level === "warn" ? "color:#b7791f;"
          : "color:#24292f");
      d.textContent = line;
      box.appendChild(d);
      box.scrollTop = box.scrollHeight;
    }
    console.log("[猎聘助手]", msg);
  }

  function updateStat() {
    const s = document.getElementById("lph_stat");
    if (!s) return;
    s.textContent = window.__lphRunning
      ? `运行中：已打招呼 ${window.__lphDone}/${window.__lphTotal}`
      : `就绪：已打招呼 ${window.__lphDone} / 目标 ${window.__lphTotal}`;
  }

  function buildUI() {
    if (document.getElementById("lph_panel")) return;
    const p = document.createElement("div");
    p.id = "lph_panel";
    p.innerHTML = `
      <div id="lph_bar">
        <span id="lph_title">猎聘海投助手</span>
        <button id="lph_scan" title="扫描职位">扫描</button>
        <button id="lph_run" title="开始">开始</button>
        <button id="lph_stop" title="停止">停止</button>
        <button id="lph_fold" title="折叠">—</button>
      </div>
      <div id="lph_body">
        <div id="lph_stat"></div>
        <div id="lph_log"></div>
      </div>`;
    p.style.cssText =
      "position:fixed;right:14px;bottom:14px;z-index:2147483000;width:340px;background:#fff;" +
      "border:1px solid #d0d7de;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.18);" +
      "font:13px/1.5 system-ui,-apple-system,sans-serif;color:#24292f";

    const bar = $("#lph_bar", p);
    bar.style.cssText =
      "display:flex;align-items:center;gap:4px;padding:8px 10px;background:#f6f8fa;" +
      "border-bottom:1px solid #e1e4e8;border-radius:9px 9px 0 0;cursor:move;user-select:none";
    bar.querySelectorAll("button").forEach((b) => {
      b.style.cssText =
        "border:1px solid #d0d7de;background:#fff;border-radius:6px;padding:3px 9px;" +
        "font:12px system-ui;cursor:pointer;color:#24292f";
    });
    $("#lph_title", bar).style.cssText = "flex:1;font-weight:500";
    $("#lph_stat", p).style.cssText =
      "padding:6px 9px;font-size:12px;color:#57606a;border-bottom:1px solid #f0f0f0";
    $("#lph_log", p).style.cssText = "height:230px;overflow-y:auto";

    document.body.appendChild(p);
    $("#lph_scan", p).onclick = scan;
    $("#lph_run", p).onclick = run;
    $("#lph_stop", p).onclick = stop;
    $("#lph_fold", p).onclick = () => {
      const b = $("#lph_body", p);
      b.style.display = b.style.display === "none" ? "" : "none";
    };
    dragify(p, bar);
  }

  function dragify(panel, handle) {
    let sx, sy, ox, oy, on = false;
    handle.addEventListener("mousedown", (e) => {
      if (e.target.tagName === "BUTTON") return;
      on = true;
      const r = panel.getBoundingClientRect();
      sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top;
      e.preventDefault();
    });
    document.addEventListener("mousemove", (e) => {
      if (!on) return;
      panel.style.left = ox + e.clientX - sx + "px";
      panel.style.top = oy + e.clientY - sy + "px";
      panel.style.right = "auto";
      panel.style.bottom = "auto";
    });
    document.addEventListener("mouseup", () => (on = false));
  }

  /* ==================================================================
   * 六、卡片识别（自适应，不依赖哈希类名）
   *
   * 猎聘 CSS Modules 的类名形如 _40108OjE3M.jobCardPcContainer，
   * 前半段哈希每次构建都变，但语义后缀稳定。
   * 新版双栏改版后连语义后缀也可能换掉，所以再加一层结构探测兜底。
   * ================================================================== */
  const CARD_SELECTORS = [
    '[class*="jobCardPcContainer"]',
    '[class*="job-card"]',
    '[class*="jobCard"]',
    '[class*="job-list-item"]',
    '[class*="jobListItem"]',
    '[data-nick*="job-card"]',
    'li[class*="job"]',
  ];

  function discoverCards() {
    // 1) 已知语义选择器，取命中最多的那组
    let best = { sel: "", els: [] };
    for (const sel of CARD_SELECTORS) {
      let els = [];
      try { els = $$(sel); } catch (e) { continue; }
      els = els.filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width >= 200 && r.height >= 60;
      });
      if (els.length > best.els.length) best = { sel, els };
    }
    if (best.els.length >= 3) return best;

    // 2) 结构探测：左半屏内、重复出现、带薪资或职位链接的块
    const vw = window.innerWidth;
    const groups = new Map();
    $$("div, li").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 200 || r.height < 60 || r.height > 420) return;
      if (r.left > vw * 0.6) return;
      const t = txt(el, 300);
      if (!t) return;
      const hasSalary = /\d+\s*[-~]\s*\d+\s*[kK]|面议|\d+[kK]/.test(t);
      const hasJobLink = !!el.querySelector('a[href*="/job/"], a[href*="jobdetail"]');
      if (!hasSalary && !hasJobLink) return;
      const key = el.tagName + "|" + String(el.className || "").slice(0, 60);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(el);
    });
    let bestGroup = { sel: "", els: [] };
    groups.forEach((els, key) => {
      if (els.length > bestGroup.els.length) {
        bestGroup = { sel: "结构探测 " + key.slice(0, 50), els };
      }
    });
    return bestGroup;
  }

  /* ==================================================================
   * 七、右侧详情 / 打招呼按钮
   * ================================================================== */
  const DETAIL_SELECTORS = [
    '[class*="jobDetail"]',
    '[class*="job-detail"]',
    '[class*="detailBox"]',
    '[class*="detail-box"]',
    '[class*="jobInfo"]',
    '[class*="job-info"]',
  ];

  function getDetailPanel() {
    const vw = window.innerWidth;
    const found = [];
    for (const s of DETAIL_SELECTORS) {
      $$(s).forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width > 280 && r.height > 200 && r.left > vw * 0.32) found.push(el);
      });
    }
    if (!found.length) return null;
    return found.sort(
      (a, b) =>
        b.getBoundingClientRect().width * b.getBoundingClientRect().height -
        a.getBoundingClientRect().width * a.getBoundingClientRect().height
    )[0];
  }

  function findGreetBtn(scope) {
    const root = scope || document;
    const candidates = $$(
      "button, a, [role='button'], [class*='btn'], [class*='Btn']",
      root
    );
    for (const el of candidates) {
      const t = txt(el, 12);
      if (!t || !GREET_RE.test(t)) continue;
      if (AVOID_BTN.some((a) => t.indexOf(a) >= 0)) continue;
      if (!isVisible(el)) continue;
      return el;
    }
    return null;
  }

  /* ==================================================================
   * 八、猎头判定 / 卡片解析
   * ================================================================== */
  const INFO_SELECTORS = {
    company: [
      ".companyName", '[class*="companyName"]',
      '[class*="company-name"]', '[class*="company"]',
    ],
    recruiter: [".recruiter-info-box", '[class*="recruiter"]'],
    title: [".jobTitleBox", '[class*="jobTitle"]', '[class*="job-title"]'],
  };
  // 改版后公司名选择器可能全部失效，用整卡文本里的高置信词兜底。
  // 不含「人才」「hire」这类泛词，避免误伤正常职位（如"人才发展专员"）。
  const HH_STRONG_KW = [
    "猎头", "人力资源", "顾问", "外包", "劳务", "派遣",
    "科锐", "万宝盛华", "中智", "外企德科", "蓝聘", "锐仕",
  ];
  // 改版后猎头/保密代招职位不再显示真实公司名，而是匿名成「某…公司」。
  // 实测样本：某知名公司 / 某北京人工智能公司 / 某北京大型IT服务公司
  //         某北京餐饮业公司 / 某北京大型整车制造公司 / 某世界500强上市公司
  //         某基金/证券/期货公司  ← 行业枚举用 / 分隔，早期正则因此漏判
  // 允许中文、字母数字和常见行业分隔符；「某」前不能紧邻中文/字母数字，
  // 避免把「北京某科技有限公司」这类正常公司名误判成匿名公司。
  // 捕获组 1 是干净的匿名公司名，用于日志诊断。
  const ANON_COMPANY_RE =
    /(?:^|[^\u4e00-\u9fa5A-Za-z0-9])(某[\u4e00-\u9fa5A-Za-z0-9/·、，,&+（）()｜\-—]{0,30}(?:公司|集团|企业))/;
  const ANON_EXTRA_RE =
    /保密招聘|公司名保密|企业名称保密|匿名公司|猎头代招|职位代招|保密代招/;

  /**
   * 汇总卡片上所有可能带猎头信号的文本。
   * 改版后标签常常不写在卡片正文里，而是挂在属性、img alt 或外层 wrapper 上，
   * 只扫 innerText 会漏判，所以把这几处一起并进来。
   */
  function collectCardText(card) {
    const parts = [txt(card, 600)];

    const els = [card];
    try { els.push(...card.querySelectorAll("*")); } catch (e) {}
    for (const el of els.slice(0, 150)) {
      if (!el.getAttribute) continue;
      for (const a of ["title", "alt", "aria-label", "data-nick", "data-tag", "data-label"]) {
        const v = el.getAttribute(a);
        if (v) parts.push(v.trim());
      }
    }

    // 标签有时挂在卡片外层的短角标元素上（如「广告」「猎头」）。
    // 只认纯短标签，必须排除兄弟职位卡片 —— 否则会把相邻卡片的标签混进来，
    // 导致整页所有卡片都被误判成猎头。
    const p = card.parentElement;
    if (p && p !== document.body) {
      for (const el of p.children) {
        if (el === card) continue;
        if (el.querySelector && el.querySelector('[class*="job"], [class*="Job"], [title]')) continue;
        const s = txt(el, 10);
        if (s && s.length <= 10) parts.push(s);
      }
    }
    return parts.join(" | ");
  }

  /** 独立短标签匹配：前后不能紧邻中文/字母数字，避免误伤「广告投放经理」 */
  function hasTag(text, tag) {
    const re = new RegExp(
      `(^|[^\\u4e00-\\u9fa5A-Za-z0-9])${tag}([^\\u4e00-\\u9fa5A-Za-z0-9]|$)`,
      "i"
    );
    return re.test(text);
  }

  /**
   * 遍历卡片内所有元素与属性，单独找以「某」开头的匿名公司名。
   * 不依赖 company 类名：改版后公司名元素的类名可能完全不带 company，
   * 且 innerText 拼接后「某」常紧邻前一个中文字（如「本科某制药公司」），
   * 用整卡文本做边界匹配会漏判，逐元素匹配则能稳定命中。
   */
  function findAnonCompany(card) {
    const els = [card];
    try { els.push(...card.querySelectorAll("*")); } catch (e) {}
    for (const el of els.slice(0, 150)) {
      const t = txt(el, 60);
      if (t) {
        const m = ANON_COMPANY_RE.exec(t);
        if (m) return m[1];
      }
      if (!el.getAttribute) continue;
      for (const a of ["title", "alt", "aria-label", "data-nick", "data-tag", "data-label"]) {
        const v = el.getAttribute(a);
        if (v) {
          const m = ANON_COMPANY_RE.exec(v.trim());
          if (m) return m[1];
        }
      }
    }
    return "";
  }

  function isHeadhunter(card) {
    const text = collectCardText(card);

    // 1) 推广/猎头标签（含属性与外层角标）
    for (const tag of HEADHUNTER_TAGS) {
      if (hasTag(text, tag)) return { hit: true, why: `带「${tag}」标签` };
    }

    // 2) 公司名：匿名公司（猎头代招）优先，再查关键词
    //    公司名元素常把城市一起带进来（如「某北京餐饮业公司 北京」），
    //    所以用非锚定匹配从里面抠出「某…公司」这一段。
    const comp = pickText(card, INFO_SELECTORS.company, 40);
    const anonComp = comp.match(ANON_COMPANY_RE);
    if (anonComp) {
      return { hit: true, why: `公司名匿名「${anonComp[1]}」（猎头代招）` };
    }
    if (comp) {
      for (const kw of HEADHUNTER_COMPANY_KW) {
        if (comp.indexOf(kw) >= 0) return { hit: true, why: `公司名含「${kw}」` };
      }
    }
    // 公司名选择器失效或没带 company 类名时，逐元素找匿名公司名，
    // 再用整卡文本（含属性/角标）兜底
    const anonEl = findAnonCompany(card);
    if (anonEl) {
      return { hit: true, why: `卡片含匿名公司名「${anonEl}」（猎头代招）` };
    }
    const anonText = text.match(ANON_COMPANY_RE);
    if (anonText) {
      return { hit: true, why: `卡片文本含匿名公司名「${anonText[1]}」（猎头代招）` };
    }
    if (ANON_EXTRA_RE.test(text)) {
      return { hit: true, why: "卡片文本含保密/代招标记" };
    }

    // 3) 整卡高置信词 —— 无条件执行。
    //    之前写成「取不到公司名才检查」，导致 comp 取到无关文本时整卡里的
    //    「猎头 / 人力资源」被完全跳过，正是漏判猎头岗位的主因。
    for (const kw of HH_STRONG_KW) {
      if (text.indexOf(kw) >= 0) return { hit: true, why: `卡片文本含「${kw}」` };
    }

    // 4) 招聘者 / 职位名
    const rec = pickText(card, INFO_SELECTORS.recruiter, 80);
    if (/猎头|顾问/.test(rec)) return { hit: true, why: "招聘者是猎头顾问" };
    const name = pickText(card, INFO_SELECTORS.title, 100);
    if (/猎头|外包|劳务派遣/.test(name)) return { hit: true, why: "职位名含猎头/外包" };

    return { hit: false };
  }

  function parseCard(card) {
    let name = "";
    const withTitle = card.querySelector("[title]");
    if (withTitle) name = (withTitle.getAttribute("title") || "").trim();
    if (!name) {
      const a = card.querySelector('a[href*="/job/"], a[href*="jobdetail"]');
      if (a) name = txt(a, 80);
    }
    if (!name) name = pickText(card, INFO_SELECTORS.title, 80);

    const t = txt(card, 500);
    if (!name) name = t.split(/[\s|·]/)[0].slice(0, 40);
    const m = t.match(/(\d+(?:\.\d+)?\s*[-~]\s*\d+\s*[kK][^\s]*(?:·\d+薪)?)/);
    const hh = isHeadhunter(card);

    return {
      card,
      name: name || "(未知职位)",
      salary: m ? m[1] : "",
      comp: pickText(card, INFO_SELECTORS.company, 40),
      hh: hh.hit,
      hhWhy: hh.why || "",
    };
  }

  function scan() {
    if (!isListPage()) {
      log("当前不是职位列表页", "err");
      return [];
    }
    const found = discoverCards();
    if (!found.els.length) {
      log("没找到职位卡片（页面可能还没加载完）", "err");
      log("诊断：请检查左侧列表卡片的 class，反馈给我即可校准", "warn");
      return [];
    }
    const list = found.els.map(parseCard);
    const hh = list.filter((x) => x.hh).length;

    window.__lphList = list.filter((x) => !x.hh);
    window.__lphTotal = window.__lphList.length;
    window.__lphDone = 0;

    log(`卡片识别方式：${found.sel}`, "ok");
    log(
      `扫描 ${list.length} 个职位：排除猎头 ${hh}，待打招呼 ${window.__lphTotal}`,
      "ok"
    );
    const hhList = list.filter((x) => x.hh).slice(0, 3);
    hhList.forEach((x) => log(`  排除：${x.name} —— ${x.hhWhy}`, "warn"));
    // 诊断：打印前 3 个未排除卡片的文本，改版后若有漏判的猎头岗位，
    // 从这里就能看出它到底带了什么标记，便于精准补关键词
    window.__lphList.slice(0, 3).forEach((x, i) =>
      log(`  样本${i + 1}：${txt(x.card, 100)}`, "warn")
    );
    updateStat();
    return list;
  }

  /* ==================================================================
   * 九、模拟 hover（旧版兜底）
   * ================================================================== */
  function hover(el) {
    ["mouseover", "mouseenter", "mousemove", "pointerover", "pointerenter"].forEach((t) => {
      try {
        el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
      } catch (e) {}
    });
  }

  function findChatBtnLegacy(card) {
    const ROOT = '[data-nick="recruiter-info-box-chat-btn"], .chatBtnBox';
    const scopes = card ? [card] : [document];
    for (const sc of scopes) {
      for (const box of $$(ROOT, sc)) {
        const btn = box.querySelector("button") || box;
        const t = txt(btn, 10);
        if (t && (t.indexOf("聊") >= 0 || GREET_RE.test(t))) {
          if (isVisible(btn)) return btn;
        }
      }
    }
    return null;
  }

  /* ==================================================================
   * 十、聊天窗处理
   * ================================================================== */
  function getChatModal() {
    return (
      $(".ant-im-modal.im-ui-basic-chat-modal") ||
      $(".im-ui-chat-container") ||
      $('[class*="ant-im-modal"]') ||
      $('[class*="chat-modal"]') ||
      $('[class*="chatModal"]')
    );
  }

  function closeChat() {
    const c = $(
      '.ant-im-modal span[aria-label="close"], .ant-im-modal .anticon-close, [class*="chat-modal"] [aria-label="close"]'
    );
    if (c) { c.click(); return true; }
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true })
    );
    return false;
  }

  /* ==================================================================
   * 十一、主流程：左列表点卡片 → 右侧详情点打招呼
   * ================================================================== */
  function stop() {
    window.__lphRunning = false;
    log("已停止", "warn");
    updateStat();
  }

  async function run() {
    if (window.__lphRunning) { log("已在运行", "warn"); return; }
    if (!isListPage()) { log("请在职位列表页运行", "err"); return; }

    const all = scan();
    if (!all.length) return;
    const targets = window.__lphList;
    if (!targets.length) {
      log("没有可打招呼的职位", "err");
      return;
    }

    window.__lphRunning = true;
    updateStat();
    log(`开始，共 ${targets.length} 个目标`, "ok");

    for (let i = 0; i < targets.length; i++) {
      if (!window.__lphRunning) break;
      if (window.__lphDone >= CONFIG.maxPerSession) {
        log(`达到上限 ${CONFIG.maxPerSession}，停止`, "warn");
        break;
      }

      const job = targets[i];
      const no = i + 1;
      log(`—— [${no}/${targets.length}] ${job.name}${job.comp ? " @ " + job.comp : ""}`);

      try { job.card.scrollIntoView({ block: "center" }); } catch (e) {}
      await sleep(300);
      try { job.card.click(); } catch (e) {}
      await sleep(700);

      const ready = await waitFor(() => {
        const d = getDetailPanel();
        if (d && findGreetBtn(d)) return true;
        return !!findGreetBtn();
      }, CONFIG.waitDetail);

      const detail = getDetailPanel();
      let btn = (detail && findGreetBtn(detail)) || findGreetBtn();

      // 双栏没找到就退回旧版 hover 浮层路径
      if (!btn) {
        hover(job.card);
        hover(job.card.querySelector('[class*="recruiter"]') || job.card);
        await sleep(500);
        btn = findChatBtnLegacy(job.card) || findGreetBtn();
      }

      if (!btn) {
        log(
          `  跳过：找不到打招呼按钮${ready ? "" : "（右侧详情也未加载）"}`,
          "err"
        );
        log("  诊断：请看详情页上打招呼按钮的文案/class，反馈给我即可校准", "warn");
        await sleep(CONFIG.interval);
        continue;
      }

      const bt = txt(btn, 12);
      if (AVOID_BTN.some((a) => bt.indexOf(a) >= 0)) {
        log(`  跳过：按钮是「${bt}」`, "err");
        continue;
      }

      log(`  点击「${bt}」`);
      btn.click();

      const modal = await waitFor(() => {
        const m = getChatModal();
        return m && isVisible(m) ? m : null;
      }, CONFIG.waitChatWindow);

      if (modal) {
        log("  聊天窗已打开，猎聘自动发送招呼语");
        await sleep(800);
        if (!closeChat()) log("  聊天窗关闭失败，继续", "warn");
        await sleep(800);
      } else {
        // 新版双栏可能不弹独立聊天窗（直接在右侧详情里沟通），
        // 只要按钮点到了就算完成，不阻塞循环
        log("  已打招呼（未检测到独立聊天窗，猎聘通常自动发送）", "ok");
      }

      window.__lphDone++;
      log(`  完成（${window.__lphDone}/${window.__lphTotal}）`, "ok");
      updateStat();

      await sleep(CONFIG.interval);
    }

    window.__lphRunning = false;
    log(`全部结束，共完成 ${window.__lphDone} 个`, "ok");
    updateStat();
  }

  /* ==================================================================
   * 十二、启动
   * ================================================================== */
  function boot() {
    buildUI();
    window.__lphDone = window.__lphDone || 0;
    window.__lphTotal = window.__lphTotal || 0;
    updateStat();
    if (isListPage()) {
      log("已就绪。先在页面上筛选好，再点「扫描」→「开始」");
      setTimeout(scan, 1000);
    } else {
      log("请在猎聘职位列表页使用（/zhaopin/）");
    }
  }

  window.addEventListener("load", boot);
  if (document.readyState === "complete") boot();
})();
