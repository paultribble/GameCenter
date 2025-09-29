// Use poker namespace
const socket = io("/poker");

/* ========= State ========= */
let myId = null;
let currentRoom = null;
let isHost = false;
let lastState = null;
let myLastStack = 0;
let bigBlind = 20;
let chipSet = [1,5,25,100,500,1000,5000];
let myHand = [];

/* Fixed design size (MUST match CSS --table-w/--table-h) */
const TABLE_W = 1400;
const TABLE_H = 900;

/* ========= DOM ========= */
const $ = (id) => document.getElementById(id);

/* Views */
const menuView = $("menuView");
const tableView = $("tableView");

/* Menu */
const goHost = $("goHost"), goJoin = $("goJoin");
const hostForm = $("hostForm"), joinForm = $("joinForm");
const hostCreate = $("hostCreate"), hostCancel = $("hostCancel");
const joinEnter = $("joinEnter"), joinCancel = $("joinCancel");
const hostRoomCode = $("hostRoomCode"), hostPlayerName = $("hostPlayerName");
const hostSB = $("hostSB"), hostBB = $("hostBB"), hostStartChips = $("hostStartChips");
const joinRoomCode = $("joinRoomCode"), joinPlayerName = $("joinPlayerName");

/* Top bar */
const roomBadge = $("roomBadge");
const leaveRoomBtn = $("leaveRoom");
const openSettings = $("openSettings");
const startBtn = $("startBtn");

/* Felt */
const seatsEl = $("seats");
const chipLayer = $("chipLayer");
const dealerBtn = $("dealerBtn");
const boardEl = $("board");
const potEl = $("pot");
const potChipsEl = $("potChips");

/* My cards (dock) */
const myCardsDock = $("myCardsDock");
const myCardsEl   = $("myCards");

/* Chip tray (bottom-left) */
const chipTray = $("chipTrayLeft");

/* Action bar */
const betAmt = $("betAmt");
const amtClear = $("amtClear");
const amtDouble = $("amtDouble");
const amtAllIn = $("amtAllIn");
const actionButtons = Array.from(document.querySelectorAll("[data-action]"));
const showOnFoldChk = $("showOnFoldChk");
const showNowBtn = $("showNow");

/* Chat */
const chatPanel = $("chatPanel"), toggleChat = $("toggleChat"), closeChat = $("closeChat");
const chatBox = $("chatBox"), chatInput = $("chatInput"), chatSend = $("chatSend");

/* Settings / CPU controls */
const settingsOverlay = $("settingsOverlay"), closeSettings = $("closeSettings");
const tabHost = $("tabHost"), tabJoin = $("tabJoin"), tabChips = $("tabChips");
const overlayHost = $("overlayHost"), overlayJoin = $("overlayJoin"), overlayChips = $("overlayChips");
const goBackToMainMenu = $("goBackToMainMenu");
const ovHostRoomCode = $("ovHostRoomCode"), ovHostPlayerName = $("ovHostPlayerName");
const ovHostSB = $("ovHostSB"), ovHostBB = $("ovHostBB"), ovHostStartChips = $("ovHostStartChips");
const ovHostCreate = $("ovHostCreate");
const ovJoinRoomCode = $("ovJoinRoomCode"), ovJoinPlayerName = $("ovJoinPlayerName"), ovJoinEnter = $("ovJoinEnter");
const chipSetInput = $("chipSetInput"), applyChipSet = $("applyChipSet"), autoScaleChips = $("autoScaleChips");

const cpuDifficulty = $("cpuDifficulty");
const cpuCount = $("cpuCount");
const addCpuBtn = $("addCpuBtn");
const cpuRemoveSelect = $("cpuRemoveSelect");
const removeCpuBtn = $("removeCpuBtn");

/* Rejoin modal */
const rejoinModal = $("rejoinModal");
const rejoinClose = $("rejoinClose");
const rejoinText  = $("rejoinText");
const rejoinExistingNameSpan = $("rejoinExistingName");
const rejoinTypedNameSpan    = $("rejoinTypedName");
const rejoinUseExistingBtn   = $("rejoinUseExisting");
const rejoinJoinNewBtn       = $("rejoinJoinNew");

/* Internal temp for modal */
let pendingExistingName = null;

/* ========= Socket ========= */
socket.on("connect", () => { myId = socket.id; });

socket.on("room:update", (data) => {
  lastState = data;
  bigBlind = data.bigBlind ?? bigBlind;
  renderCommunity(data);
  renderSeatsAndPiles(data);
  renderMyCardsDock();
  refreshCpuRemoveList();
  fitTableToStage();

  // ensure tray exists and has chips (build once per load or when chipSet changes)
  if (chipTray && chipTray.childElementCount === 0) buildChipTray();
});

socket.on("room:error", (msg) => {
  toastErr(escapeHtml(String(msg || "Error")));
});

socket.on("chat:msg", ({ from, msg }) => {
  const div = document.createElement("div");
  div.innerHTML = `<b>${escapeHtml(from)}:</b> ${escapeHtml(msg)}`;
  chatBox.appendChild(div);
  chatBox.scrollTop = chatBox.scrollHeight;
});

socket.on("game:showdown", ({ winners }) => {
  // Winner banner: "<Name> wins!" with reason underneath
  const first = (winners && winners[0]) ? winners[0] : null;
  let title = first ? `${first.name} wins!` : "Hand complete";
  const lines = (winners||[]).map(w => `${w.reason} (+${w.win})`).join("\n");
  showToast(`${escapeHtml(title)}\n${escapeHtml(lines)}`, { type: "success", timeout: 6000 });
});

socket.on("me:hand", ({ hand }) => {
  myHand = Array.isArray(hand) ? hand.slice(0,2) : [];
  renderMyCardsDock();
});

/* Rejoin-choice (modal) */
socket.on("room:rejoin-choice", ({ existingName }) => {
  pendingExistingName = existingName;
  const typed = (joinPlayerName.value || "Player").trim();
  rejoinExistingNameSpan.textContent = existingName;
  rejoinTypedNameSpan.textContent    = typed;
  rejoinText.textContent = `We found an offline seat from this device named “${existingName}”. Reclaim that seat or join as a new player with the typed name “${typed}”.`;
  rejoinModal.classList.remove("hidden");
});

/* ========= Helpers ========= */
function showView(which){
  if (which==="menu"){ menuView.classList.add("active"); tableView.classList.remove("active"); }
  else { tableView.classList.add("active"); menuView.classList.remove("active"); }
}
function ensureTableLaidOut(){
  requestAnimationFrame(() => {
    if (lastState) renderSeatsAndPiles(lastState);
    fitTableToStage();
  });
}

function escapeHtml(s){ return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function setActiveTab(which){
  tabHost.classList.toggle("active", which==="host");
  tabJoin.classList.toggle("active", which==="join");
  tabChips.classList.toggle("active", which==="chips");
  overlayHost.classList.toggle("hidden", which!=="host");
  overlayJoin.classList.toggle("hidden", which!=="join");
  overlayChips.classList.toggle("hidden", which!=="chips");
}
function chipColor(v){ if(v>=5000)return"orange"; if(v>=1000)return"yellow"; if(v>=500)return"purple"; if(v>=100)return"black"; if(v>=25)return"green"; if(v>=5)return"red"; return"white"; }
function decompose(amount){
  const dens=[...chipSet].sort((a,b)=>b-a); const out=[]; let r=Math.max(0,Math.floor(amount||0));
  for(const d of dens){ const n=Math.floor(r/d); if(n>0) out.push({denom:d,qty:n}); r-=n*d; } if(r>0) out.push({denom:1,qty:r}); return out;
}

/* Card nodes */
function createCardFace(code) {
  const [rankRaw = "", suit = ""] = String(code || "").slice(0, 2).split("");
  const rank = rankRaw === "T" ? "10" : rankRaw; // render "T" as "10"
  const isRed = suit === "♥" || suit === "♦";

  const el = document.createElement("div");
  el.className = `card ${isRed ? "red" : "black"}`;
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", `${rank}${suit}`);

  el.innerHTML = `
    <svg viewBox="0 0 56 78" focusable="false" aria-hidden="true">
      <!-- rank in top-left -->
      <text x="6" y="14" class="idx" font-size="14" font-weight="900">${rank}</text>
      <text x="6" y="26" class="corner-suit" font-size="18">${suit}</text>

      <!-- big center pip -->
      <text x="28" y="46" class="pip" font-size="28" text-anchor="middle">${suit}</text>
    </svg>
  `;
  return el;
}
function createCardBack(){
  const div = document.createElement("div");
  div.className = "card back";
  return div;
}

/* Chip nodes */
function makeChipNode(denom, {mini=false}={}) {
  const color = chipColor(denom);
  const base = document.createElement(mini ? "div" : "button");
  base.type = mini ? undefined : "button";
  base.className = (mini ? "chip-mini chip" : "chip-btn chip") + " " + color;

  const face = document.createElement("div"); face.className = "chip-face";
  const ring = document.createElement("div"); ring.className = "chip-ring";
  const label = document.createElement("div"); label.className = "chip-label"; label.textContent = denom;

  base.appendChild(face); base.appendChild(ring); base.appendChild(label);
  return base;
}

/* Build bottom-left chip tray */
function buildChipTray(){
  if (!chipTray) return;
  chipTray.innerHTML = "";
  const dens=[...chipSet].sort((a,b)=>a-b);
  for(const d of dens){
    const btn = makeChipNode(d, {mini:false});
    btn.addEventListener("click", () => {
      betAmt.value = String(Number(betAmt.value || 0) + d);
    });
    chipTray.appendChild(btn);
  }
}

/* Fit the fixed-size table to the available stage (scale only) */
function fitTableToStage(){
  const stage = document.getElementById("tableStage");
  const canvas = document.getElementById("tableCanvas");
  if (!stage || !canvas) return;
  const pad = 24;
  const availW = Math.max(200, stage.clientWidth  - pad*2);
  const availH = Math.max(200, stage.clientHeight - pad*2);
  const scale = Math.min(availW / TABLE_W, availH / TABLE_H);
  canvas.style.transform = `translate(-50%, -50%) scale(${scale})`;
}
window.addEventListener("resize", fitTableToStage);

/* ========= Rendering ========= */
function renderCommunity(state){
  boardEl.innerHTML = "";
  (state.board||[]).forEach(c=>{ const s=createCardFace(c); boardEl.appendChild(s); });
  potEl.textContent = state.pot ?? 0;
  drawPile(potChipsEl, state.pot || 0);
}

function renderSeatsAndPiles(state){
  const seats = seatsEl;

  // Using fixed design space (TABLE_W/H); no clientWidth reads
  const w = TABLE_W, h = TABLE_H;

  seats.innerHTML = "";
  chipLayer.innerHTML = "";

  const players = state.players || [];
  const n = players.length || 1;

  const cx = w / 2, cy = h / 2;
  const rx = w * 0.43, ry = h * 0.34;

  const myIdx = players.findIndex(p => p.id === myId);
  const baseOffset = (myIdx >= 0 ? Math.PI/2 - (2*Math.PI*myIdx/n) : Math.PI/12);
  const cur = (state.currentToAct ?? -1);

  const fragSeats = document.createDocumentFragment();
  const fragLayer = document.createDocumentFragment();

  players.forEach((p, idx) => {
    const theta = baseOffset + 2*Math.PI*idx/n;
    const sx = cx + rx*Math.cos(theta);
    const sy = cy + ry*Math.sin(theta);

    // Seat container
    const seat = document.createElement("div");
    seat.className = "seat";
    seat.style.left = `${sx}px`;
    seat.style.top  = `${sy}px`;

    // Seat bubble
    const isEligible = p.inHand && !p.folded && (p.chips ?? 0) >= 0;
    const isTurn = (idx === cur) && isEligible;
    const classes = ["bubble"];
    if (isTurn) classes.push("turn");
    if (p.folded) classes.push("folded");

    const initials = (p.name || "").trim().slice(0,2).toUpperCase();
    const bubble = document.createElement("div");
    bubble.className = classes.join(" ");
    bubble.innerHTML = `
      <div class="avatar">${escapeHtml(initials)}</div>
      <div>
        <div class="name">${escapeHtml(p.name)}${idx===state.dealerIndex ? " (D)" : ""}</div>
        <div class="meta">${p.inHand ? (p.folded ? "Folded" : "In Hand") : "Sitting out"}</div>
      </div>
      <div class="stack">💰 ${p.chips}<br/><span class="meta">Bet: ${p.bet}</span></div>
    `;
    seat.appendChild(bubble);
    fragSeats.appendChild(seat);

    // Seat cards (toward center)
    const rpx = rx * 0.65, rpy = ry * 0.65;
    const cpx = cx + rpx*Math.cos(theta);
    const cpy = cy + rpy*Math.sin(theta);
    const cards = document.createElement("div");
    cards.className = "seat-cards";
    cards.style.left = `${cpx}px`;
    cards.style.top  = `${cpy}px`;

    const showUp = !!(p.inHand && !p.folded && p.id === myId && myHand.length === 2);
    const c1 = showUp ? createCardFace(myHand[0]) : createCardBack();
    const c2 = showUp ? createCardFace(myHand[1]) : createCardBack();
    cards.appendChild(c1);
    cards.appendChild(c2);
    fragLayer.appendChild(cards);

    // Bet pile (closer to center)
    const px = cx + rx*0.82*Math.cos(theta);
    const py = cy + ry*0.82*Math.sin(theta);
    const pile = document.createElement("div");
    pile.className = "chip-pile";
    pile.style.left = `${px}px`;
    pile.style.top  = `${py}px`;
    fragLayer.appendChild(pile);
    drawPile(pile, p.bet || 0);

    if (p.id === myId) myLastStack = p.chips;
  });

  seats.appendChild(fragSeats);
  chipLayer.appendChild(fragLayer);

  // Dealer button
  if (typeof state.dealerIndex === "number" && state.dealerIndex >= 0 && state.players[state.dealerIndex]) {
    const theta = baseOffset + 2*Math.PI*state.dealerIndex/n;
    const x = cx + (rx+26)*Math.cos(theta);
    const y = cy + (ry+26)*Math.sin(theta);
    dealerBtn.style.left = `${x}px`;
    dealerBtn.style.top  = `${y}px`;
    dealerBtn.classList.remove("hidden");
  } else {
    dealerBtn.classList.add("hidden");
  }
}

function drawPile(container, amount){
  container.innerHTML = "";
  const val = Number(amount) || 0;
  if (val <= 0) return;

  const parts = decompose(val);
  const layers = [];
  parts.forEach(({denom, qty}) => {
    const count = Math.min(qty, 10);   // cap per denom for render sanity
    for (let i = 0; i < count; i++) layers.push(denom);
  });

  const spread = Math.min(14, Math.max(6, Math.floor(layers.length / 1.5)));

  layers.forEach((d, i) => {
    const chip = makeChipNode(d, { mini: true });
    chip.style.zIndex = String(100 + i);

    const dx = (i * 2 - spread);  // ± horizontal fanning
    const dy = (-i * 1.5);        // stack upward slightly

    // center each chip on the pile center point
    chip.style.left = `calc(50% + ${dx}px)`;
    chip.style.top  = `calc(50% + ${dy}px)`;

    container.appendChild(chip);
  });
}

function renderMyCardsDock(){
  if (!lastState) { myCardsDock.classList.add("hidden"); return; }
  const me = (lastState.players || []).find(p => p.id === myId);
  const stage = lastState.stage;
  const inRound = stage === "preflop" || stage === "flop" || stage === "turn" || stage === "river";
  const shouldShow = !!(me && me.inHand && !me.folded && inRound && myHand && myHand.length === 2);
  if (!shouldShow) {
    myCardsDock.classList.add("hidden");
    myCardsEl.innerHTML = "";
    return;
  }
  myCardsEl.innerHTML = "";
  myHand.slice(0,2).forEach((c) => {
    const wrap = document.createElement("div");
    wrap.className = "my-card";
    const el = createCardFace(c);
    wrap.appendChild(el);
    myCardsEl.appendChild(wrap);
  });
  myCardsDock.classList.remove("hidden");
}

/* ===== Toast utility ===== */
function showToast(message, { type = "info", timeout = 3000 } = {}) {
  const wrap = document.getElementById("toasts") || (() => {
    const d = document.createElement("div");
    d.id = "toasts";
    d.className = "toasts";
    document.body.appendChild(d);
    return d;
  })();

  const t = document.createElement("div");
  t.className = `toast ${type}`;

  const icon =
    type === "success" ? "✅" :
    type === "warn"    ? "⚠️" :
    type === "error"   ? "⛔" : "💬";

  t.innerHTML = `
    <div class="icon">${icon}</div>
    <div class="msg">${message}</div>
    <button class="close" aria-label="Dismiss">✖</button>
  `;

  const close = () => {
    t.style.animation = "toastOut .18s ease-in forwards";
    setTimeout(() => t.remove(), 180);
  };

  t.querySelector(".close").onclick = close;
  wrap.appendChild(t);

  if (timeout > 0) setTimeout(close, timeout);
}

/* convenience flavors */
const toastInfo = (m, opts={}) => showToast(m, { type:"info", ...opts });
const toastOk   = (m, opts={}) => showToast(m, { type:"success", ...opts });
const toastWarn = (m, opts={}) => showToast(m, { type:"warn", ...opts });
const toastErr  = (m, opts={}) => showToast(m, { type:"error", ...opts });

/* ========= Menu ========= */
goHost.onclick = () => { hostForm.classList.remove("hidden"); joinForm.classList.add("hidden"); };
goJoin.onclick = () => { joinForm.classList.remove("hidden"); hostForm.classList.add("hidden"); };
hostCancel.onclick = () => hostForm.classList.add("hidden");
joinCancel.onclick = () => joinForm.classList.add("hidden");

hostCreate.onclick = () => {
  const code = hostRoomCode.value.trim().toUpperCase(); if(!code) return alert("Enter a room code.");
  const name = hostPlayerName.value.trim() || "Player";
  const sb = Number(hostSB.value || 10), bb = Number(hostBB.value || 20);
  const startingChips = Number(hostStartChips.value || 2000);
  currentRoom = code; isHost = true; bigBlind = bb;
  socket.emit("room:create", { code, name, smallBlind: sb, bigBlind: bb });
  showView("table"); roomBadge.textContent = `Room: ${code}`;
  autoScaleFromGame();
  ensureTableLaidOut();
  buildChipTray();
};

joinEnter.onclick = () => {
  const code = joinRoomCode.value.trim().toUpperCase(); if(!code) return alert("Enter a room code.");
  const name = joinPlayerName.value.trim() || "Player";
  currentRoom = code; isHost = false;
  socket.emit("room:join", { code, name, forceNew: false, reclaim: false });
  showView("table"); roomBadge.textContent = `Room: ${code}`;
  ensureTableLaidOut();
  buildChipTray();
};

/* ========= Actions ========= */
amtClear.onclick  = () => { betAmt.value = "0"; };
amtDouble.onclick = () => { betAmt.value = String(Math.floor(Number(betAmt.value||0) * 2)); };
amtAllIn.onclick  = () => { betAmt.value = String(myLastStack); };
actionButtons.forEach(btn => {
  btn.onclick = () => {
    if(!currentRoom || !lastState) return;
    const type = btn.dataset.action;
    const amount = Number(betAmt.value || 0);
    socket.emit("action", { code: currentRoom, type, amount });
    if (type === "fold" && showOnFoldChk.checked) socket.emit("player:show", { code: currentRoom });
  };
});
startBtn.onclick = () => {
  if (!currentRoom) return;
  const startVal = Number(hostStartChips.value || 0) || Number(ovHostStartChips.value || 2000);
  socket.emit("game:start", { code: currentRoom, startingChips: startVal });
};
showNowBtn.onclick = () => { if (currentRoom) socket.emit("player:show", { code: currentRoom }); };

/* ========= Chat ========= */
toggleChat.onclick = () => chatPanel.classList.toggle("hidden");
closeChat.onclick = () => chatPanel.classList.add("hidden");
chatSend.onclick = sendChat;
chatInput.addEventListener("keydown", (e)=>{ if(e.key==="Enter") sendChat(); });
function sendChat(){ const msg=chatInput.value.trim(); if(!msg||!currentRoom) return; socket.emit("chat",{code:currentRoom,msg}); chatInput.value=""; }

/* ========= Settings / Nav ========= */
openSettings.onclick = () => {
  ovHostRoomCode.value = hostRoomCode.value || currentRoom || "";
  ovHostPlayerName.value = hostPlayerName.value || joinPlayerName.value || "";
  ovHostSB.value = hostSB.value || "10";
  ovHostBB.value = hostBB.value || "20";
  ovHostStartChips.value = hostStartChips.value || "2000";
  ovJoinRoomCode.value = joinRoomCode.value || currentRoom || "";
  ovJoinPlayerName.value = joinPlayerName.value || hostPlayerName.value || "";
  chipSetInput.value = chipSet.join(",");
  settingsOverlay.classList.remove("hidden"); setActiveTab("host");
};
closeSettings.onclick = () => settingsOverlay.classList.add("hidden");
tabHost.onclick = () => setActiveTab("host");
tabJoin.onclick = () => setActiveTab("join");
tabChips.onclick = () => setActiveTab("chips");

applyChipSet.onclick = () => {
  const vals = chipSetInput.value.trim().split(",").map(s=>Number(s.trim())).filter(v=>Number.isFinite(v)&&v>0);
  if (!vals.length) return alert("Enter valid positive numbers.");
  chipSet = [...new Set(vals)].sort((a,b)=>a-b);
  buildChipTray();
  alert("Chip set updated.");
};
autoScaleChips.onclick = () => { autoScaleFromGame(); chipSetInput.value = chipSet.join(","); buildChipTray(); alert("Chip set auto-scaled."); };

goBackToMainMenu.onclick = () => {
  if(currentRoom) socket.emit("room:leave", { code: currentRoom });
  currentRoom=null; isHost=false; lastState=null; myHand=[];
  seatsEl.innerHTML=""; chipLayer.innerHTML=""; boardEl.innerHTML=""; potEl.textContent="0"; potChipsEl.innerHTML="";
  renderMyCardsDock();
  settingsOverlay.classList.add("hidden"); showView("menu");
};
leaveRoomBtn.onclick = () => {
  if(!currentRoom) return;
  socket.emit("room:leave",{code:currentRoom});
  currentRoom=null; isHost=false; lastState=null; myHand=[];
  seatsEl.innerHTML=""; chipLayer.innerHTML=""; boardEl.innerHTML=""; potEl.textContent="0"; potChipsEl.innerHTML="";
  renderMyCardsDock();
  showView("menu");
};

/* ==== CPU Controls (host-only; server enforces permission) ==== */
addCpuBtn.onclick = () => {
  if (!currentRoom) return alert("Join or host a table first.");
  const count = Math.max(1, Math.min(6, Number(cpuCount.value)||1));
  const difficulty = cpuDifficulty.value || "normal";
  socket.emit("cpu:add", { code: currentRoom, prefix: "CPU", count, difficulty });
};
removeCpuBtn.onclick = () => {
  if (!currentRoom) return;
  const name = cpuRemoveSelect.value;
  if (!name) return;
  socket.emit("cpu:remove", { code: currentRoom, playerId: name });
};
function refreshCpuRemoveList(){
  if (!lastState) return;
  const sel = cpuRemoveSelect;
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = `<option value="">(none)</option>`;
  (lastState.players||[])
    .filter(p => !p.id) // likely CPU
    .forEach(p => {
      const opt = document.createElement("option");
      opt.value = p.name;
      opt.textContent = p.name;
      sel.appendChild(opt);
    });
  if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
}

/* ========= Rejoin Modal ========= */
rejoinClose.onclick = () => { rejoinModal.classList.add("hidden"); pendingExistingName = null; };
rejoinUseExistingBtn.onclick = () => {
  if (!currentRoom || !pendingExistingName) return;
  socket.emit("room:join", { code: currentRoom, name: pendingExistingName, reclaim: true });
  rejoinModal.classList.add("hidden");
  pendingExistingName = null;
};
rejoinJoinNewBtn.onclick = () => {
  if (!currentRoom) return;
  const typed = (joinPlayerName.value || "Player").trim();
  socket.emit("room:join", { code: currentRoom, name: typed, forceNew: true });
  rejoinModal.classList.add("hidden");
  pendingExistingName = null;
};

/* ========= Misc ========= */
function autoScaleFromGame(){
  const bb = bigBlind || 20;
  let base = 1; if(bb>=50)base=5; if(bb>=200)base=25; if(bb>=1000)base=100; if(bb>=5000)base=500;
  chipSet = [...new Set([base, base*5, base*25, base*100, base*500, base*1000])].filter(v=>v>0).slice(0,6);
}

/* ========= Init ========= */
showView("menu");
fitTableToStage();
