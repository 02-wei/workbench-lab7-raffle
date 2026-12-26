"use strict";

/* ==========================================================================
   年会大屏抽奖系统 · 抽奖逻辑
   文件：raffle.js
   结构：基础数据 → 状态与页面引用 → 名单/抽奖池 → 渲染 → 抽奖 → 配置
         → 结果与移除 → 弹窗与键盘 → 庆祝与提示 → 事件绑定与初始化
   ========================================================================== */

/* ---------- 1. 基础数据 ---------- */

// 默认参与人员：本实验名单先用 JS 数组写死，可在「抽奖配置」中粘贴新名单覆盖
const DEFAULT_PARTICIPANTS = [
  "陈思远", "林晓彤", "周子涵", "王嘉怡", "李昊然", "张雨桐",
  "刘俊杰", "赵欣怡", "黄梓轩", "吴梦琪", "徐文博", "孙雅静",
  "胡一鸣", "朱婉清", "高晨曦", "何明轩", "郭诗涵", "马天宇",
  "罗心怡", "梁宇航", "宋佳宁", "唐浩然", "许若曦", "韩子墨"
];

// 奖项按由高到低的顺序展示；默认名额合计 1 + 2 + 3 + 5 + 6 = 17 个
const PRIZES = [
  { id: "special", name: "特等奖", defaultQuota: 1 },
  { id: "first", name: "一等奖", defaultQuota: 2 },
  { id: "second", name: "二等奖", defaultQuota: 3 },
  { id: "third", name: "三等奖", defaultQuota: 5 },
  { id: "lucky", name: "幸运奖", defaultQuota: 6 }
];

const ROLL_INTERVAL = 90;          // 滚动时每 90 毫秒切换一次随机高亮
const TONE_COUNT = 8;              // 头像底色共 8 组来回循环
const CONFETTI_COLORS = ["#f6c453", "#ffe7a3", "#ff8a65", "#fff4dc", "#e85d4a", "#d9a544"];

/* ---------- 2. 状态与页面引用 ---------- */

let participants = DEFAULT_PARTICIPANTS.slice(); // 原始名单（slice 复制，不改动常量）
let quotas = {};
let winners = {};
PRIZES.forEach(function (prize) {
  quotas[prize.id] = prize.defaultQuota;
  winners[prize.id] = [];
});

let excludeWinners = true;         // 「排除已中奖人员」开关
let currentPrizeId = "third";      // 默认先抽三等奖，一次可抽出 5 人
let timer = null;                  // setInterval 返回的定时器编号
let isRolling = false;             // 是否正在滚动
let rollPool = [];                 // 本轮滚动可用的随机名单
let lastRollName = "";             // 滚动中当前大屏显示的名字
let lastPickIndex = -1;            // 上一次随机下标（避免连续重复）
let lastRound = null;              // 最近一轮结果：{ prizeId, names, short }
let highlightedCard = null;        // 当前带 rolling 类的卡片
let cardEls = new Map();           // 姓名 → 卡片元素
let toastTimer = null;
let confettiTimer = null;
let lastFocusBeforeModal = null;

const wallEl = document.getElementById("wall");
const stagePrizeEl = document.getElementById("stagePrize");
const stageQuotaEl = document.getElementById("stageQuota");
const stageCenterEl = document.getElementById("stageCenter");
const stageCaptionEl = document.getElementById("stageCaption");
const stageNameEl = document.getElementById("stageName");
const stageSubEl = document.getElementById("stageSub");
const statPeopleEl = document.getElementById("statPeople");
const statWinnersEl = document.getElementById("statWinners");
const wallHintEl = document.getElementById("wallHint");

const prizeSelectEl = document.getElementById("prizeSelect");
const drawBtnEl = document.getElementById("drawBtn");
const drawBtnTextEl = document.getElementById("drawBtnText");
const openConfigBtnEl = document.getElementById("openConfigBtn");
const openResultBtnEl = document.getElementById("openResultBtn");
const resultCountEl = document.getElementById("resultCount");

const configModalEl = document.getElementById("configModal");
const configCloseBtnEl = document.getElementById("configCloseBtn");
const configCancelBtnEl = document.getElementById("configCancelBtn");
const configSaveBtnEl = document.getElementById("configSaveBtn");
const configErrorEl = document.getElementById("configError");
const rosterInputEl = document.getElementById("rosterInput");
const rosterCountEl = document.getElementById("rosterCount");
const quotaGridEl = document.getElementById("quotaGrid");
const quotaSummaryEl = document.getElementById("quotaSummary");
const excludeToggleEl = document.getElementById("excludeToggle");

const resultModalEl = document.getElementById("resultModal");
const resultCloseBtnEl = document.getElementById("resultCloseBtn");
const resultConfirmBtnEl = document.getElementById("resultConfirmBtn");
const resultSummaryEl = document.getElementById("resultSummary");
const resultGroupsEl = document.getElementById("resultGroups");

const toastEl = document.getElementById("toast");
const confettiLayerEl = document.getElementById("confettiLayer");

/* ---------- 3. 名单、抽奖池与查询小工具 ---------- */

function getPrizeById(prizeId) {
  for (let i = 0; i < PRIZES.length; i++) {
    if (PRIZES[i].id === prizeId) return PRIZES[i];
  }
  return PRIZES[0];
}

function getCurrentPrize() {
  return getPrizeById(currentPrizeId);
}

function remainingSlots(prizeId) {
  return quotas[prizeId] - winners[prizeId].length;
}

// 汇总所有已经中奖的人（跨奖项去重）
function collectWinners() {
  const result = [];
  for (let i = 0; i < PRIZES.length; i++) {
    const list = winners[PRIZES[i].id];
    for (let j = 0; j < list.length; j++) {
      if (result.indexOf(list[j]) === -1) {
        result.push(list[j]);
      }
    }
  }
  return result;
}

// 计算某个奖项当前还能参与的抽奖池：
// 1. slice() 复制原始名单，不污染原数组；
// 2. indexOf(x) 判断是否已在本奖项中过奖、是否需要排除已中奖人员；
// 3. splice(k, 1) 从池中移除不符合条件的人。
function getCandidatePool(prizeId) {
  const pool = participants.slice();
  const allWinners = collectWinners();
  for (let i = pool.length - 1; i >= 0; i--) {
    const name = pool[i];
    const wonThisPrize = winners[prizeId].indexOf(name) !== -1;
    const shouldExclude = excludeWinners && allWinners.indexOf(name) !== -1;
    if (wonThisPrize || shouldExclude) {
      pool.splice(i, 1);
    }
  }
  return pool;
}

// 把「每行一个 / 逗号 / 顿号 / 分号 / 空格」分隔的文本解析成去重后的姓名数组
function parseNames(text) {
  const tokens = String(text || "").split(/[\s,，、;；]+/);
  const names = [];
  let duplicates = 0;
  for (let i = 0; i < tokens.length; i++) {
    const name = tokens[i].trim();
    if (name === "") continue;
    if (names.indexOf(name) !== -1) {
      duplicates++;
      continue;
    }
    names.push(name);
  }
  return { names: names, duplicates: duplicates };
}

function getAvatarChar(name) {
  const chars = Array.from(String(name).trim());
  return chars.length > 0 ? chars[0].toUpperCase() : "?";
}

/* ---------- 4. 页面渲染 ---------- */

// 依据 participants 动态创建照片墙卡片（Document 对象创建元素）
function buildWall() {
  wallEl.replaceChildren();
  cardEls = new Map();
  highlightedCard = null;

  participants.forEach(function (name, index) {
    const card = document.createElement("div");
    card.className = "card tone-" + (index % TONE_COUNT);
    card.setAttribute("role", "listitem");
    card.dataset.name = name;
    card.title = name;

    const badge = document.createElement("span");
    badge.className = "win-badge";
    badge.textContent = "中奖";
    badge.setAttribute("aria-hidden", "true");

    const avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.setAttribute("aria-hidden", "true");

    const avatarChar = document.createElement("span");
    avatarChar.className = "avatar-char";
    avatarChar.textContent = getAvatarChar(name);

    const avatarArt = document.createElement("img");
    avatarArt.className = "avatar-art";
    avatarArt.src = "assets/avatar.svg";
    avatarArt.alt = "";
    avatarArt.draggable = false;

    avatar.appendChild(avatarChar);
    avatar.appendChild(avatarArt);

    const cardName = document.createElement("p");
    cardName.className = "card-name";
    cardName.textContent = name;

    card.appendChild(badge);
    card.appendChild(avatar);
    card.appendChild(cardName);
    wallEl.appendChild(card);
    cardEls.set(name, card);
  });

  syncWall();
}

// 根据中奖记录切换 win 类（classList.add / remove），并同步无障碍标签
function syncWall() {
  const allWinners = collectWinners();
  participants.forEach(function (name) {
    const card = cardEls.get(name);
    if (!card) return;
    const hasWon = allWinners.indexOf(name) !== -1;
    card.classList.remove("win");
    if (hasWon) {
      card.classList.add("win");
      card.setAttribute("aria-label", name + "，已中奖");
    } else {
      card.setAttribute("aria-label", name + "，未中奖");
    }
  });
}

function clearRollingHighlight() {
  if (highlightedCard) {
    highlightedCard.classList.remove("rolling");
    highlightedCard = null;
  }
}

function highlightRolling(name) {
  if (highlightedCard) {
    highlightedCard.classList.remove("rolling");
  }
  const nextCard = cardEls.get(name);
  highlightedCard = nextCard || null;
  if (highlightedCard) {
    highlightedCard.classList.add("rolling");
  }
}

function prizeOptionLabel(prize) {
  const quota = quotas[prize.id];
  const drawn = winners[prize.id].length;
  const remain = quota - drawn;
  if (quota === 0) return prize.name + "（未设名额）";
  if (remain <= 0) return prize.name + "（已抽完）";
  if (drawn > 0) return prize.name + "（剩 " + remain + " 名）";
  return prize.name + "（" + remain + " 名）";
}

function renderSelect() {
  prizeSelectEl.replaceChildren();
  PRIZES.forEach(function (prize) {
    const option = document.createElement("option");
    option.value = prize.id;
    option.textContent = prizeOptionLabel(prize);
    prizeSelectEl.appendChild(option);
  });
  prizeSelectEl.value = currentPrizeId;
}

function renderStats() {
  const uniqueWinners = collectWinners();
  statPeopleEl.textContent = String(participants.length);
  statWinnersEl.textContent = String(uniqueWinners.length);
  resultCountEl.textContent = String(uniqueWinners.length);
  resultCountEl.setAttribute("aria-label", "已中奖 " + uniqueWinners.length + " 人");
  wallHintEl.textContent = "共 " + participants.length + " 位伙伴 · 金色卡片代表已中奖";
}

// 中央大屏：滚动名字、本轮中奖名单、该奖项已有名单或待抽提示
function renderStage() {
  const prize = getCurrentPrize();
  const list = winners[prize.id];
  const quota = quotas[prize.id];
  const remain = quota - list.length;

  stagePrizeEl.textContent = prize.name;
  stageQuotaEl.textContent = quota === 0
    ? "未设置名额"
    : "名额 " + quota + " 名 · 已抽 " + list.length + " 名";

  stageCenterEl.classList.remove("is-idle", "is-rolling", "is-result", "is-single", "is-many");
  stageNameEl.classList.remove("tick");

  if (isRolling) {
    stageCenterEl.classList.add("is-rolling");
    stageCaptionEl.textContent = "正在抽取 · " + prize.name;
    stageNameEl.textContent = lastRollName || "……";
    stageSubEl.textContent = "剩余 " + remain + " 个名额，点击「暂停抽奖」揭晓";
    return;
  }

  if (lastRound && lastRound.prizeId === prize.id) {
    const names = lastRound.names;
    const text = names.join("、");
    stageCenterEl.classList.add("is-result");
    if (names.length === 1) stageCenterEl.classList.add("is-single");
    if (text.length > 12) stageCenterEl.classList.add("is-many");
    stageCaptionEl.textContent = "恭喜中奖";
    stageNameEl.textContent = text;
    if (lastRound.short) {
      stageSubEl.textContent = "候场人员不足，本轮仅抽出 " + names.length + " 名";
    } else if (names.length > 1) {
      stageSubEl.textContent = "本轮共抽出 " + names.length + " 名幸运伙伴";
    } else {
      stageSubEl.textContent = "恭喜这位幸运伙伴，掌声送给你";
    }
    return;
  }

  if (list.length > 0) {
    const text = list.join("、");
    stageCenterEl.classList.add("is-result");
    if (list.length === 1) stageCenterEl.classList.add("is-single");
    if (text.length > 12) stageCenterEl.classList.add("is-many");
    stageCaptionEl.textContent = remain > 0 ? prize.name + " · 已中奖" : prize.name + " · 中奖名单";
    stageNameEl.textContent = text;
    stageSubEl.textContent = remain > 0
      ? "已抽出 " + list.length + " 名，还剩 " + remain + " 个名额"
      : "本奖项已抽取完毕，可选择其他奖项";
    return;
  }

  stageCenterEl.classList.add("is-idle");
  if (quota === 0) {
    stageCaptionEl.textContent = "暂未设置名额";
    stageNameEl.textContent = "敬请期待";
    stageSubEl.textContent = "请前往「抽奖配置」设置本奖项人数";
  } else {
    stageCaptionEl.textContent = "好运即将揭晓";
    stageNameEl.textContent = "虚位以待";
    stageSubEl.textContent = "点击「开始抽奖」或按空格键，让幸运降临";
  }
}

// 底部按钮与顶部入口的可用状态、按钮文案
function updateDrawControls() {
  const prize = getCurrentPrize();
  const quota = quotas[prize.id];
  const remain = quota - winners[prize.id].length;
  let label = "开始抽奖";
  let disabled = false;

  if (isRolling) {
    label = "暂停抽奖";
  } else if (quota === 0) {
    label = "未设置名额";
    disabled = true;
  } else if (remain <= 0) {
    label = "已抽完";
    disabled = true;
  } else if (getCandidatePool(prize.id).length === 0) {
    label = "候场人员不足";
    disabled = true;
  }

  drawBtnTextEl.textContent = label;
  drawBtnEl.disabled = disabled;
  drawBtnEl.setAttribute("aria-label", label);
  if (isRolling) {
    drawBtnEl.classList.add("is-rolling");
  } else {
    drawBtnEl.classList.remove("is-rolling");
  }

  // 滚动过程中锁定奖项选择与两个弹窗入口，避免抽奖状态被中途打乱
  prizeSelectEl.disabled = isRolling;
  openConfigBtnEl.disabled = isRolling;
  openResultBtnEl.disabled = isRolling;
}

function renderAll() {
  renderSelect();
  renderStage();
  renderStats();
  updateDrawControls();
  if (!resultModalEl.classList.contains("hide")) {
    renderResults();
  }
}

/* ---------- 5. 抽奖核心：setInterval 滚动 / clearInterval 暂停 ---------- */

function startRoll() {
  if (isRolling) return;
  const prize = getCurrentPrize();
  const quota = quotas[prize.id];
  const remain = quota - winners[prize.id].length;

  if (quota === 0) {
    showToast("「" + prize.name + "」暂未设置名额，请先前往「抽奖配置」设置。");
    return;
  }
  if (remain <= 0) {
    showToast("「" + prize.name + "」已抽完，请选择其他奖项。");
    return;
  }
  const pool = getCandidatePool(prize.id);
  if (pool.length === 0) {
    showToast("候场人员不足，无法继续抽取。");
    return;
  }

  rollPool = pool;
  lastRound = null;
  lastPickIndex = -1;
  lastRollName = "";
  isRolling = true;

  renderStage();
  renderStats();
  updateDrawControls();

  rollTick(); // 立即显示第一位滚动名字，避免开局空屏
  timer = setInterval(rollTick, ROLL_INTERVAL);
}

// 每次定时触发的滚动帧：随机取下标 → 大屏换名 → 对应卡片加 rolling 类
function rollTick() {
  if (rollPool.length === 0) return;

  let index = Math.floor(Math.random() * rollPool.length);
  if (rollPool.length > 1 && index === lastPickIndex) {
    index = (index + 1) % rollPool.length; // 防止连续两帧重复同一张卡片
  }
  lastPickIndex = index;
  lastRollName = rollPool[index];

  stageNameEl.textContent = lastRollName;
  // 重新触发一次跳动动画，让换名更有节奏感
  stageNameEl.classList.remove("tick");
  void stageNameEl.offsetWidth;
  stageNameEl.classList.add("tick");

  highlightRolling(lastRollName);
}

function pauseRoll() {
  if (!isRolling) return;

  clearInterval(timer); // 停止滚动
  timer = null;
  isRolling = false;
  clearRollingHighlight();
  stageNameEl.classList.remove("tick");

  const prize = getCurrentPrize();
  const list = winners[prize.id];
  const remain = quotas[prize.id] - list.length;
  const pool = getCandidatePool(prize.id).slice();
  const drawn = [];

  // 「暂停」时大屏上正在滚动的名字直接锁定为本轮第一位中奖者
  if (lastRollName !== "") {
    const hit = pool.indexOf(lastRollName);
    if (hit !== -1 && drawn.length < remain) {
      drawn.push(lastRollName);
      pool.splice(hit, 1);
    }
  }

  // 再随机抽出该奖项剩余名额，抽到的人立即从池中 splice 移除，保证同轮不重复
  while (drawn.length < remain && pool.length > 0) {
    const k = Math.floor(Math.random() * pool.length);
    const name = pool.splice(k, 1)[0];
    drawn.push(name);
  }

  // 中奖结果逐条追加进 winners 数组（push）
  for (let i = 0; i < drawn.length; i++) {
    list.push(drawn[i]);
  }

  lastRollName = "";
  lastRound = drawn.length > 0
    ? { prizeId: prize.id, names: drawn, short: drawn.length < remain }
    : null;

  syncWall();   // 中奖卡片加上 win 类，金色定格
  renderAll();

  if (drawn.length > 0) {
    launchConfetti();
  }
  if (drawn.length === 0) {
    showToast("候场人员不足，本轮未能抽出中奖者。");
  } else if (drawn.length < remain) {
    showToast("候场人员不足，本轮仅抽出 " + drawn.length + " 名。");
  }
}

// 按钮与空格键共用的开始 / 暂停入口
function toggleDraw() {
  if (isRolling) {
    pauseRoll();
    return;
  }

  const prize = getCurrentPrize();
  const quota = quotas[prize.id];
  const remain = quota - winners[prize.id].length;
  if (quota === 0) {
    showToast("「" + prize.name + "」暂未设置名额，请先前往「抽奖配置」设置。");
    return;
  }
  if (remain <= 0) {
    showToast("「" + prize.name + "」已抽完，请选择其他奖项。");
    return;
  }
  if (getCandidatePool(prize.id).length === 0) {
    showToast("候场人员不足，无法继续抽取。");
    return;
  }
  startRoll();
}

/* ---------- 6. 抽奖配置弹窗 ---------- */

// 构建各奖项名额输入框（只需执行一次）
function buildQuotaGrid() {
  quotaGridEl.replaceChildren();
  PRIZES.forEach(function (prize, index) {
    const item = document.createElement("label");
    item.className = "quota-item";
    item.htmlFor = "quota-" + prize.id;

    const name = document.createElement("span");
    name.className = "quota-name";

    const order = document.createElement("span");
    order.className = "quota-order";
    order.textContent = String(index + 1).padStart(2, "0");

    const nameText = document.createElement("span");
    nameText.textContent = prize.name;
    name.appendChild(order);
    name.appendChild(nameText);

    const field = document.createElement("span");
    field.className = "quota-field";

    const input = document.createElement("input");
    input.type = "number";
    input.id = "quota-" + prize.id;
    input.min = "0";
    input.max = "99";
    input.step = "1";
    input.inputMode = "numeric";
    input.value = String(quotas[prize.id]);
    input.setAttribute("aria-label", prize.name + "名额");
    input.addEventListener("input", updateQuotaSummary);

    const unit = document.createElement("span");
    unit.className = "quota-unit";
    unit.textContent = "名";

    field.appendChild(input);
    field.appendChild(unit);
    item.appendChild(name);
    item.appendChild(field);
    quotaGridEl.appendChild(item);
  });
}

// 读取名额草稿：0–99 的整数，空值 / 小数 / 非法字符都视为无效
function readQuotaDraft() {
  const draft = {};
  let valid = true;
  PRIZES.forEach(function (prize) {
    const input = document.getElementById("quota-" + prize.id);
    const raw = input ? input.value.trim() : "";
    const value = Number(raw);
    if (raw === "" || !Number.isInteger(value) || value < 0 || value > 99) {
      valid = false;
      draft[prize.id] = 0;
    } else {
      draft[prize.id] = value;
    }
  });
  return { draft: draft, valid: valid };
}

function updateQuotaSummary() {
  const result = readQuotaDraft();
  let total = 0;
  PRIZES.forEach(function (prize) {
    total += result.draft[prize.id];
  });
  const roster = parseNames(rosterInputEl.value);
  quotaSummaryEl.classList.remove("is-warn");

  if (!result.valid) {
    quotaSummaryEl.textContent = "请输入 0–99 的整数";
    quotaSummaryEl.classList.add("is-warn");
    return;
  }

  let text = "共设 " + total + " 个名额";
  if (excludeToggleEl.checked && total > roster.names.length) {
    text += " · 超过参与人数 " + roster.names.length;
    quotaSummaryEl.classList.add("is-warn");
  }
  quotaSummaryEl.textContent = text;
}

function updateRosterPreview() {
  const parsed = parseNames(rosterInputEl.value);
  rosterCountEl.classList.remove("is-warn");
  if (parsed.names.length === 0) {
    rosterCountEl.textContent = "还没有识别到名字";
    rosterCountEl.classList.add("is-warn");
    return;
  }
  let text = "识别到 " + parsed.names.length + " 位伙伴";
  if (parsed.duplicates > 0) {
    text += "（已去除 " + parsed.duplicates + " 个重复）";
  }
  rosterCountEl.textContent = text;
}

function openConfig() {
  if (isRolling) return;
  rosterInputEl.value = participants.join("\n");
  excludeToggleEl.checked = excludeWinners;
  PRIZES.forEach(function (prize) {
    const input = document.getElementById("quota-" + prize.id);
    if (input) input.value = String(quotas[prize.id]);
  });
  configErrorEl.textContent = "";
  updateRosterPreview();
  updateQuotaSummary();
  openModal(configModalEl);
}

function saveConfig() {
  const parsed = parseNames(rosterInputEl.value);
  const quotaResult = readQuotaDraft();
  const newNames = parsed.names;
  const newQuotas = quotaResult.draft;
  configErrorEl.textContent = "";

  if (newNames.length === 0) {
    configErrorEl.textContent = "请至少填写一位参与人员的姓名。";
    rosterInputEl.focus();
    return;
  }
  if (!quotaResult.valid) {
    configErrorEl.textContent = "各奖项名额需填写 0–99 之间的整数。";
    return;
  }
  for (let i = 0; i < PRIZES.length; i++) {
    const prize = PRIZES[i];
    if (newQuotas[prize.id] < winners[prize.id].length) {
      configErrorEl.textContent = "「" + prize.name + "」已抽出 " + winners[prize.id].length + " 人，名额不能少于已抽人数。";
      return;
    }
  }

  const rosterChanged = newNames.length !== participants.length || newNames.some(function (name, index) {
    return name !== participants[index];
  });

  participants = newNames;
  quotas = newQuotas;
  excludeWinners = excludeToggleEl.checked;

  if (rosterChanged) {
    // 名单换了：不再存在于名单中的中奖记录同步移除
    PRIZES.forEach(function (prize) {
      winners[prize.id] = winners[prize.id].filter(function (name) {
        return participants.indexOf(name) !== -1;
      });
    });
    buildWall();
  } else {
    syncWall();
  }

  lastRound = null;
  renderAll();
  closeModal(configModalEl);

  if (parsed.duplicates > 0) {
    showToast("配置已保存，已自动去除 " + parsed.duplicates + " 个重复名字");
  } else {
    showToast("抽奖配置已保存");
  }
}

/* ---------- 7. 抽奖结果弹窗：分组展示与闭包删除 ---------- */

function renderResults() {
  resultGroupsEl.replaceChildren();
  let totalRecords = 0;

  PRIZES.forEach(function (prize) {
    const list = winners[prize.id];
    totalRecords += list.length;

    const group = document.createElement("section");
    group.className = "result-group";
    group.dataset.prize = prize.id;

    const head = document.createElement("div");
    head.className = "result-group-head";

    const title = document.createElement("h3");
    title.className = "result-prize";
    title.textContent = prize.name;

    const count = document.createElement("span");
    count.className = "result-count-badge";
    count.textContent = list.length + " / " + quotas[prize.id] + " 名";

    head.appendChild(title);
    head.appendChild(count);

    const body = document.createElement("div");
    body.className = "result-names";

    if (list.length === 0) {
      const empty = document.createElement("span");
      empty.className = "result-empty";
      empty.textContent = quotas[prize.id] === 0 ? "未设置名额" : "暂未抽奖";
      body.appendChild(empty);
    } else {
      list.forEach(function (name) {
        const tag = document.createElement("button");
        tag.type = "button";
        tag.className = "winner-tag";
        tag.title = "点击移除「" + name + "」的中奖资格";
        tag.setAttribute("aria-label", name + "，点击移除中奖资格");

        const nameSpan = document.createElement("span");
        nameSpan.textContent = name;

        const removeMark = document.createElement("span");
        removeMark.className = "tag-remove";
        removeMark.textContent = "×";
        removeMark.setAttribute("aria-hidden", "true");

        tag.appendChild(nameSpan);
        tag.appendChild(removeMark);

        // 闭包：记住本轮要删除的中奖者姓名（以及所属奖项）
        tag.addEventListener("click", function (n) {
          return function () { removeWinner(prize.id, n); };
        }(name));

        body.appendChild(tag);
      });
    }

    group.appendChild(head);
    group.appendChild(body);
    resultGroupsEl.appendChild(group);
  });

  const unique = collectWinners();
  let totalQuota = 0;
  PRIZES.forEach(function (prize) {
    totalQuota += quotas[prize.id];
  });
  resultSummaryEl.textContent = "已抽出 " + unique.length + " 位幸运伙伴 · 共 " + totalRecords + " 条中奖记录 · 共设 " + totalQuota + " 个名额";
}

// 删除某人的中奖资格：从对应奖项名单中 splice 掉，卡片取消 win 类，自动回到抽奖池
function removeWinner(prizeId, name) {
  const list = winners[prizeId];
  const index = list.indexOf(name);
  if (index === -1) return;

  list.splice(index, 1);
  lastRound = null;
  syncWall();
  renderAll(); // 结果弹窗处于打开状态时会重新渲染分组
  showToast("已移除「" + name + "」的中奖资格，TA 已回到抽奖池。");
}

function openResults() {
  if (isRolling) return;
  renderResults();
  openModal(resultModalEl);
}

/* ---------- 8. 弹窗显隐、焦点与键盘 ---------- */

function isAnyModalOpen() {
  return !configModalEl.classList.contains("hide") || !resultModalEl.classList.contains("hide");
}

function openModal(modal) {
  lastFocusBeforeModal = document.activeElement;
  modal.classList.remove("hide");                 // classList 切换 .hide 显示弹窗
  modal.setAttribute("aria-hidden", "false");
  const panel = modal.querySelector(".modal-panel");
  if (panel) {
    panel.setAttribute("tabindex", "-1");
    panel.focus({ preventScroll: true });
  }
}

function closeModal(modal) {
  modal.classList.add("hide");                    // classList 切换 .hide 隐藏弹窗
  modal.setAttribute("aria-hidden", "true");
  if (lastFocusBeforeModal && document.contains(lastFocusBeforeModal) && typeof lastFocusBeforeModal.focus === "function") {
    lastFocusBeforeModal.focus({ preventScroll: true });
  }
  lastFocusBeforeModal = null;
}

// 打开弹窗时把 Tab 焦点锁在弹窗内部
function trapFocus(event) {
  const modal = !configModalEl.classList.contains("hide")
    ? configModalEl
    : (!resultModalEl.classList.contains("hide") ? resultModalEl : null);
  if (!modal) return;

  const selector = "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex=\"-1\"])";
  const focusables = Array.prototype.slice.call(modal.querySelectorAll(selector)).filter(function (el) {
    return el.offsetParent !== null;
  });
  if (focusables.length === 0) return;

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;

  if (focusables.indexOf(active) === -1) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function handleKeydown(event) {
  // Esc 关闭当前打开的弹窗
  if (event.key === "Escape") {
    if (!configModalEl.classList.contains("hide")) {
      closeModal(configModalEl);
      return;
    }
    if (!resultModalEl.classList.contains("hide")) {
      closeModal(resultModalEl);
      return;
    }
  }

  if (event.key === "Tab") {
    trapFocus(event);
    return;
  }

  // 空格键：代替底部按钮控制「开始 / 暂停」
  if (event.code !== "Space" && event.key !== " ") return;
  if (isAnyModalOpen()) return; // 弹窗打开时，空格留给输入框与弹窗内按钮

  const target = event.target;
  const tag = target && target.tagName ? target.tagName.toLowerCase() : "";
  if (tag === "input" || tag === "textarea" || tag === "select" || (target && target.isContentEditable)) {
    return; // 正在输入或选择时不抢空格键
  }

  event.preventDefault(); // 阻止页面滚动 / 防止按钮被空格重复触发
  if (event.repeat) return; // 长按空格不连续抽奖
  toggleDraw();
}

/* ---------- 9. 庆祝彩纸与轻提示 ---------- */

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// 动态创建一把彩纸，下落结束后删除元素；再次中奖会先清空上一轮彩纸
function launchConfetti() {
  if (prefersReducedMotion()) return;
  confettiLayerEl.replaceChildren();

  const count = 56;
  for (let i = 0; i < count; i++) {
    const piece = document.createElement("span");
    piece.className = "confetti" + (i % 4 === 0 ? " is-round" : "");
    piece.style.setProperty("--x", (Math.random() * 100).toFixed(2) + "%");
    piece.style.setProperty("--dx", ((Math.random() - 0.5) * 240).toFixed(0) + "px");
    piece.style.setProperty("--delay", (Math.random() * 0.35).toFixed(2) + "s");
    piece.style.setProperty("--dur", (1.7 + Math.random() * 1.3).toFixed(2) + "s");
    piece.style.setProperty("--rot", (Math.random() * 720 - 360).toFixed(0) + "deg");
    piece.style.setProperty("--color", CONFETTI_COLORS[i % CONFETTI_COLORS.length]);
    piece.style.setProperty("--w", (6 + Math.floor(Math.random() * 6)) + "px");
    piece.style.setProperty("--h", (10 + Math.floor(Math.random() * 8)) + "px");
    confettiLayerEl.appendChild(piece);
  }

  clearTimeout(confettiTimer);
  confettiTimer = setTimeout(function () {
    confettiLayerEl.replaceChildren(); // 删除上一轮彩纸元素
  }, 3400);
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () {
    toastEl.classList.remove("show");
  }, 2800);
}

/* ---------- 10. 事件绑定与启动 ---------- */

function bindEvents() {
  // 抽奖按钮与奖项选择
  drawBtnEl.addEventListener("click", toggleDraw);
  prizeSelectEl.addEventListener("change", function () {
    if (isRolling) return;
    currentPrizeId = prizeSelectEl.value;
    renderStage();
    updateDrawControls();
  });

  // 顶部两个入口
  openConfigBtnEl.addEventListener("click", openConfig);
  openResultBtnEl.addEventListener("click", openResults);

  // 配置弹窗
  configCloseBtnEl.addEventListener("click", function () { closeModal(configModalEl); });
  configCancelBtnEl.addEventListener("click", function () { closeModal(configModalEl); });
  configSaveBtnEl.addEventListener("click", saveConfig);
  rosterInputEl.addEventListener("input", function () {
    updateRosterPreview();
    updateQuotaSummary();
  });
  excludeToggleEl.addEventListener("change", updateQuotaSummary);
  configModalEl.addEventListener("click", function (event) {
    if (event.target === configModalEl) closeModal(configModalEl); // 点击遮罩关闭
  });

  // 结果弹窗
  resultCloseBtnEl.addEventListener("click", function () { closeModal(resultModalEl); });
  resultConfirmBtnEl.addEventListener("click", function () { closeModal(resultModalEl); });
  resultModalEl.addEventListener("click", function (event) {
    if (event.target === resultModalEl) closeModal(resultModalEl);
  });

  // 全局键盘：空格开始 / 暂停，Esc 关闭弹窗，Tab 焦点圈定
  document.addEventListener("keydown", handleKeydown);
}

function init() {
  buildQuotaGrid();
  buildWall();
  renderSelect();
  renderStage();
  renderStats();
  updateDrawControls();
  bindEvents();
}

init();
