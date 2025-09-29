// games/poker/server.js
// Full Poker module (human + CPU) mounted on a Socket.IO namespace.
// Export a function that attaches handlers to the provided namespace.

export function registerPoker({ io: nsp /* namespace */, app }) {
  /** ----------------- Game State ----------------- **/

  const rooms = new Map();

  /** ----------------- Utilities ----------------- **/

  const SUITS = ["♠", "♥", "♦", "♣"];
  const RANKS = ["2","3","4","5","6","7","8","9","T","J","Q","K","A"];

  function newDeck() {
    const d = [];
    for (const s of SUITS) for (const r of RANKS) d.push(r + s);
    for (let i = d.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [d[i], d[j]] = [d[j], d[i]];
    }
    return d;
  }

  function nextIndexAlive(room, startIdx, { mustBeInHand = true } = {}) {
    const n = room.players.length;
    for (let step = 1; step <= n; step++) {
      const idx = (startIdx + step) % n;
      const p = room.players[idx];
      if (!p) continue;
      if (p.kicked) continue;
      if (p.connectionAlive === false && !p.isCPU) continue;
      if (!mustBeInHand) return idx;
      if (p.inHand && !p.folded && p.chips >= 0) return idx;
    }
    return null;
  }

  function activePlayers(room) {
    return room.players.filter(p => p.inHand && !p.folded && p.chips >= 0);
  }

  function everyoneActedOrAllIn(room) {
    const alive = activePlayers(room);
    if (alive.length <= 1) return true;
    return alive.every(p => p.hasActedInRound && (p.bet === room.lastRaiseTo || p.chips === 0));
  }

  function resetRoundBets(room) {
    room.players.forEach(p => { p.bet = 0; p.hasActedInRound = false; });
    room.lastAggressor = null;
    room.lastRaiseTo = 0;
    room.roundBetsTotal = 0;
  }

  function takeBetsToPot(room) {
    let sum = 0;
    room.players.forEach(p => { sum += p.bet; p.bet = 0; });
    room.pot += sum;
  }

  function dealToPlayers(room) {
    room.players.forEach(p => {
      p.hand = [room.deck.pop(), room.deck.pop()];
      p.inHand = p.chips > 0;
      p.folded = false;
      p.hasActedInRound = false;
      p.bet = 0;
    });
  }

  function advanceStage(room) {
    if (room.stage === "preflop") {
      room.deck.pop(); // burn
      room.board = [room.deck.pop(), room.deck.pop(), room.deck.pop()];
      room.stage = "flop";
    } else if (room.stage === "flop") {
      room.deck.pop(); // burn
      room.board.push(room.deck.pop());
      room.stage = "turn";
    } else if (room.stage === "turn") {
      room.deck.pop(); // burn
      room.board.push(room.deck.pop());
      room.stage = "river";
    } else if (room.stage === "river") {
      room.stage = "showdown";
    }
  }

  function broadcastRoom(room) {
    nsp.to(room.code).emit("room:update", publicRoomView(room));
  }

  function publicRoomView(room) {
    return {
      code: room.code,
      stage: room.stage,
      board: room.board,
      pot: room.pot,
      smallBlind: room.smallBlind,
      bigBlind: room.bigBlind,
      dealerIndex: room.dealerIndex,
      currentToAct: room.currentToAct,
      players: room.players.map((p, idx) => ({
        id: p.id || null,
        name: p.name,
        chips: p.chips,
        seat: p.seat,
        inHand: p.inHand,
        folded: p.folded,
        bet: p.bet,
        isMe: false,
        seatIndex: idx
      }))
    };
  }

  /** ----------------- Hand Evaluation ----------------- **/

  const rankToVal = (r) => "23456789TJQKA".indexOf(r);
  function parseCard(c) { return { r: c[0], s: c[1], v: rankToVal(c[0]) }; }

  function combos(arr, k) {
    const out = [];
    function rec(start, pick) {
      if (pick.length === k) { out.push(pick.slice()); return; }
      for (let i = start; i < arr.length; i++) {
        pick.push(arr[i]); rec(i+1, pick); pick.pop();
      }
    }
    rec(0, []);
    return out;
  }

  function score5(cards) {
    const vs = cards.map(c => c.v).sort((a,b)=>b-a);
    const counts = new Map();
    const suitCounts = new Map();
    for (const c of cards) {
      counts.set(c.v, (counts.get(c.v) || 0) + 1);
      suitCounts.set(c.s, (suitCounts.get(c.s) || 0) + 1);
    }
    const isFlush = [...suitCounts.values()].some(n => n === 5);
    const uniq = [...new Set(vs)];
    let isStraight = false, topStraight = -1;
    if (uniq.length >= 5) {
      const sorted = uniq.slice().sort((a,b)=>b-a);
      for (let i = 0; i <= sorted.length-5; i++) {
        if (sorted[i]-1===sorted[i+1] && sorted[i+1]-1===sorted[i+2] && sorted[i+2]-1===sorted[i+3] && sorted[i+3]-1===sorted[i+4]) {
          isStraight = true; topStraight = sorted[i]; break;
        }
      }
      if (!isStraight && sorted.includes(12) && sorted.includes(3) && sorted.includes(2) && sorted.includes(1) && sorted.includes(0)) {
        isStraight = true; topStraight = 3; // 5-high
      }
    }
    if (isFlush && isStraight) {
      const bySuit = {};
      for (const c of cards) { bySuit[c.s] ??= []; bySuit[c.s].push(c); }
      for (const s in bySuit) {
        if (bySuit[s].length === 5) {
          const vals = bySuit[s].map(c=>c.v);
          const u = [...new Set(vals)].sort((a,b)=>b-a);
          let ok=false, top=-1;
          if (u.length===5) {
            if (u[0]-1===u[1] && u[1]-1===u[2] && u[2]-1===u[3] && u[3]-1===u[4]) { ok=true; top=u[0]; }
            if (!ok && u.includes(12) && u.includes(3) && u.includes(2) && u.includes(1) && u.includes(0)) { ok=true; top=3; }
          }
          if (ok) return [8, top]; // Straight Flush
        }
      }
    }
    const groups = [...counts.entries()].sort((a,b)=>{ if (b[1] !== a[1]) return b[1]-a[1]; return b[0]-a[0]; });
    if (groups[0][1] === 4) {
      const four = groups[0][0];
      const kicker = groups.find(g => g[0] !== four)[0];
      return [7, four, kicker];
    }
    if (groups[0][1] === 3 && groups[1] && groups[1][1] === 2) {
      return [6, groups[0][0], groups[1][0]];
    }
    if (isFlush) return [5, ...vs];
    if (isStraight) return [4, topStraight];
    if (groups[0][1] === 3) {
      const trips = groups[0][0];
      const kickers = groups.filter(g => g[0] !== trips).map(g=>g[0]).sort((a,b)=>b-a);
      return [3, trips, ...kickers];
    }
    if (groups[0][1] === 2 && groups[1] && groups[1][1] === 2) {
      const pairHigh = Math.max(groups[0][0], groups[1][0]);
      const pairLow = Math.min(groups[0][0], groups[1][0]);
      const kicker = groups.find(g => g[1]===1)[0];
      return [2, pairHigh, pairLow, kicker];
    }
    if (groups[0][1] === 2) {
      const pair = groups[0][0];
      const kickers = groups.filter(g => g[1]===1).map(g=>g[0]).sort((a,b)=>b-a);
      return [1, pair, ...kickers];
    }
    return [0, ...vs];
  }

  function best5of7(seven) {
    const parsed = seven.map(parseCard);
    const fiveCombos = combos(parsed, 5);
    let best = null;
    let bestCombo = null;
    for (const c5 of fiveCombos) {
      const s = score5(c5);
      if (!best || compareScore(s, best) > 0) { best = s; bestCombo = c5; }
    }
    return { score: best, combo: bestCombo };
  }

  function compareScore(a, b) {
    for (let i=0;i<Math.max(a.length,b.length);i++){
      const av = a[i] ?? -1, bv = b[i] ?? -1;
      if (av !== bv) return av - bv;
    }
    return 0;
  }

  function rankString(score) {
    const cat = score[0];
    const valToRank = (v)=>"23456789TJQKA"[v];
    switch (cat) {
      case 8: return `Straight Flush (${valToRank(score[1])}-high)`;
      case 7: return `Four of a Kind (${valToRank(score[1])}s)`;
      case 6: return `Full House (${valToRank(score[1])}s over ${valToRank(score[2])}s)`;
      case 5: return `Flush`;
      case 4: return `Straight (${valToRank(score[1])}-high)`;
      case 3: return `Three of a Kind (${valToRank(score[1])}s)`;
      case 2: return `Two Pair (${valToRank(score[1])}s & ${valToRank(score[2])}s)`;
      case 1: return `Pair (${valToRank(score[1])}s)`;
      default: return `High Card`;
    }
  }

  function getClientKey(socket) {
    const ip = (socket.handshake.headers["x-forwarded-for"] || socket.handshake.address || "")
                .toString().split(",")[0].trim();
    const ua = (socket.handshake.headers["user-agent"] || "").toString();
    return `${ip}|${ua.slice(0,120)}`;
  }

  /** ----------------- CPU Helpers ----------------- **/

  function clearCpuTimer(room){
    if (room._cpuTimer) {
      clearTimeout(room._cpuTimer);
      room._cpuTimer = null;
    }
  }

  function maybeScheduleCpuTurn(room){
    clearCpuTimer(room);
    if (room.stage === "lobby" || room.stage === "showdown") return;
    const idx = room.currentToAct;
    if (idx === null || idx === undefined) return;
    const p = room.players[idx];
    if (!p || p.kicked) return;
    const inHand = p.inHand && !p.folded && p.chips >= 0;
    if (!inHand) return;
    if (!p.isCPU) return;

    const delay = 700 + Math.floor(Math.random()*900); // 0.7–1.6s “thinking”
    room._cpuTimer = setTimeout(() => {
      room._cpuTimer = null;
      cpuAct(room, idx);
    }, delay);
  }

  function addCpuPlayers(room, { prefix="CPU", count=1, difficulty="normal" }){
    let added = 0;
    for (let i = 0; i < count; i++){
      if (room.players.length >= room.maxPlayers) break;
      const name = `${prefix} ${autoNum(room, prefix)}`;
      const seat = room.players.length;
      room.players.push({
        id: null,
        clientKey: `CPU|${Date.now()}|${Math.random().toString(36).slice(2)}`,
        isCPU: true,
        cpu: { difficulty },
        name,
        chips: 0,
        seat,
        inHand: false,
        folded: false,
        hasActedInRound: false,
        bet: 0,
        hand: [],
        connectionAlive: true,
        kicked: false
      });
      added++;
    }
    return added;
  }

  function autoNum(room, prefix){
    const nums = room.players
      .filter(p => (p.name || "").startsWith(prefix))
      .map(p => Number((p.name || "").split(" ").pop()))
      .filter(n => Number.isFinite(n));
    let n = 1;
    while (nums.includes(n)) n++;
    return n;
  }

  function preflopScore(hand){
    if (!hand || hand.length !== 2) return 0;
    const [a,b] = hand;
    const ra = "23456789TJQKA".indexOf(a[0]);
    const rb = "23456789TJQKA".indexOf(b[0]);
    const sa = a[1], sb = b[1];
    let sc = 0;
    if (ra === rb) sc += 6;
    if (sa === sb) sc += 2;
    sc += (ra >= 9) ? 2 : 0;
    sc += (rb >= 9) ? 2 : 0;
    const gap = Math.abs(ra - rb);
    if (gap === 1) sc += 1;
    return sc;
  }

  function stageCategory(room, p){
    if (room.stage === "preflop") return 0;
    const seven = [...(p.hand||[]), ...(room.board||[])];
    if (seven.length < 5) return 0;
    const { score } = best5of7(seven);
    return score?.[0] ?? 0;
  }

  function cpuAct(room, idx){
    const p = room.players[idx];
    if (!p || !p.isCPU) return;
    if (!p.inHand || p.folded || p.chips < 0) return;
    if (room.currentToAct !== idx) return;

    const bb = room.bigBlind || 20;
    const toCall = Math.max(0, room.lastRaiseTo - p.bet);
    const minRaiseTo = Math.max(room.lastRaiseTo || bb, bb);

    let action = "check";
    let amount = 0;

    const diff = (p.cpu?.difficulty || "normal");
    const pre = preflopScore(p.hand || []);
    const cat = stageCategory(room, p);
    const strong = (cat >= 3) || (pre >= 8);
    const medium = (cat === 2) || (pre >= 6);
    const rng = Math.random();

    if (toCall === 0) {
      if (strong) {
        if (diff === "hard")      { action = "bet"; amount = Math.max(minRaiseTo, bb*3 + Math.floor(Math.random()*bb*2)); }
        else if (diff === "normal"){ action = (rng<0.75?"bet":"check"); amount = Math.max(minRaiseTo, bb*2); }
        else                      { action = (rng<0.55?"bet":"check"); amount = Math.max(minRaiseTo, bb*1); }
      } else if (medium) {
        if (diff === "hard")      { action = (rng<0.65?"bet":"check"); amount = Math.max(minRaiseTo, bb*2); }
        else if (diff === "normal"){ action = (rng<0.45?"bet":"check"); amount = minRaiseTo; }
        else                      { action = "check"; }
      } else {
        action = "check";
      }
    } else {
      const potOddsOK = (toCall <= Math.max(bb*2, Math.floor(room.pot*0.25)));
      if (strong) {
        if (p.chips <= toCall) { action = "allin"; }
        else if (diff === "hard" && rng < 0.6) { action = "raise"; amount = Math.max(room.lastRaiseTo + bb*2, minRaiseTo + bb*2); }
        else { action = "call"; }
      } else if (medium) {
        if (potOddsOK) { action = (rng<0.8 ? "call" : "fold"); }
        else { action = (rng<0.15 ? "call" : "fold"); }
      } else {
        if (toCall <= Math.min(bb, Math.floor(p.chips*0.05))) action = (rng<0.3?"call":"fold");
        else action = "fold";
      }
    }

    if (action === "bet" || action === "raise") {
      amount = Math.max(amount, minRaiseTo);
      const need = amount - p.bet;
      if (need >= p.chips) {
        action = "allin";
        amount = 0;
      }
    }

    applyCpuAction(room, idx, action, amount);
    broadcastRoom(room);
    maybeScheduleCpuTurn(room);
  }

  /** ----------------- Socket Handlers (namespace) ----------------- **/

  nsp.on("connection", (socket) => {
    socket.on("room:create", ({ code, name, smallBlind = 10, bigBlind = 20 }) => {
      if (!code || rooms.has(code)) {
        socket.emit("room:error", "Room code unavailable.");
        return;
      }
      const room = {
        code,
        players: [],
        hostId: socket.id,
        smallBlind: Number(smallBlind) || 10,
        bigBlind: Number(bigBlind) || 20,
        minPlayers: 2,
        maxPlayers: 9,
        deck: [],
        board: [],
        pot: 0,
        sidePots: [],
        dealerIndex: 0,
        currentToAct: null,
        stage: "lobby",
        lastAggressor: null,
        lastRaiseTo: 0,
        roundBetsTotal: 0,
        _cpuTimer: null
      };
      rooms.set(code, room);
      socket.join(code);
      addOrRebindBySignature(room, socket, name, { forceNew: true });
      broadcastRoom(room);
    });

    socket.on("room:join", ({ code, name, forceNew = false, reclaim = false }) => {
      const room = rooms.get(code);
      if (!room) return socket.emit("room:error", "Room not found.");

      const res = addOrRebindBySignature(room, socket, name, { forceNew, reclaim });
      if (res.status === "kicked") return socket.emit("room:error", "You are kicked from this room.");

      if (res.status === "ask-choice") {
        socket.emit("room:rejoin-choice", { existingName: res.payload.existingName });
        return;
      }

      if (res.status === "added" && room.players.length > room.maxPlayers) {
        room.players.pop();
        return socket.emit("room:error", "Room full.");
      }

      socket.join(code);

      const me = room.players.find(pl => pl.id === socket.id);
      if (me) {
        if (me.inHand && me.hand && me.hand.length === 2) {
          nsp.to(socket.id).emit("me:hand", { hand: me.hand });
        } else {
          nsp.to(socket.id).emit("me:hand", { hand: [] });
        }
      }

      if (res.status === "rejoined") socket.emit("room:error", "Rejoined your seat.");
      broadcastRoom(room);
      maybeScheduleCpuTurn(room);
    });

    socket.on("room:leave", ({ code }) => {
      const room = rooms.get(code);
      if (!room) return;
      const p = room.players.find(pl => pl.id === socket.id);
      if (p) p.connectionAlive = false;
      socket.leave(code);
      broadcastRoom(room);
      maybeScheduleCpuTurn(room);
    });

    socket.on("player:kick", ({ code, targetId }) => {
      const room = rooms.get(code); if (!room) return;
      if (socket.id !== room.hostId) return socket.emit("room:error", "Only host can kick.");
      const idx = room.players.findIndex(p => p.id === targetId);
      if (idx >= 0) {
        room.players[idx].kicked = true;
        if (room.players[idx].id) nsp.to(room.players[idx].id).emit("room:error", "You were kicked from the table.");
        removePlayerByIndex(room, idx);
        broadcastRoom(room);
        maybeScheduleCpuTurn(room);
      }
    });

    // CPU controls (host only)
    socket.on("cpu:add", ({ code, prefix="CPU", count=1, difficulty="normal" }) => {
      const room = rooms.get(code); if (!room) return;
      if (socket.id !== room.hostId) return socket.emit("room:error", "Only host can add CPUs.");
      count = Math.max(1, Math.min(6, Number(count)||1));
      const added = addCpuPlayers(room, { prefix, count, difficulty });
      if (!added) return socket.emit("room:error", "No seats available.");
      room.players.forEach((p,i)=>p.seat=i);
      broadcastRoom(room);
      maybeScheduleCpuTurn(room);
    });

    socket.on("cpu:remove", ({ code, seat }) => {
      const room = rooms.get(code); if (!room) return;
      if (socket.id !== room.hostId) return socket.emit("room:error", "Only host can remove CPUs.");
      let idx = -1;
      if (Number.isFinite(seat)) {
        idx = room.players.findIndex(p => p.isCPU && p.seat === Number(seat));
      } else {
        for (let i = room.players.length - 1; i >= 0; i--) {
          if (room.players[i].isCPU) { idx = i; break; }
        }
      }
      if (idx < 0) return socket.emit("room:error", "CPU not found.");
      removePlayerByIndex(room, idx);
      broadcastRoom(room);
      maybeScheduleCpuTurn(room);
    });

    // Player voluntarily shows cards (before showdown)
    socket.on("player:show", ({ code }) => {
      const room = rooms.get(code); if (!room) return;
      const me = room.players.find(pl => pl.id === socket.id);
      if (!me || !me.hand) return;
      nsp.to(code).emit("seat:show", { playerId: me.id, hand: me.hand.slice(0,2) });
    });

    socket.on("game:start", ({ code, startingChips = 2000 }) => {
      const room = rooms.get(code);
      if (!room) return;
      if (socket.id !== room.hostId) return socket.emit("room:error", "Only host can start.");
      if (room.players.length < room.minPlayers) return socket.emit("room:error", "Not enough players.");
      startHand(room, startingChips);
      maybeScheduleCpuTurn(room);
    });

    socket.on("action", ({ code, type, amount }) => {
      const room = rooms.get(code);
      if (!room) return;
      const idx = room.players.findIndex(p => p.id === socket.id);
      if (idx === -1) return;
      if (room.currentToAct !== idx) return;

      const ok = applyHumanAction(room, idx, type, Number(amount)||0, socket);
      if (!ok) return;

      broadcastRoom(room);
      maybeScheduleCpuTurn(room);
    });

    socket.on("chat", ({ code, msg }) => {
      const room = rooms.get(code);
      if (!room) return;
      const p = room.players.find(pl => pl.id === socket.id);
      nsp.to(code).emit("chat:msg", { from: p?.name || "Unknown", msg: String(msg || "").slice(0, 300) });
    });

    socket.on("disconnect", () => {
      for (const room of rooms.values()) {
        const p = room.players.find(pl => pl.id === socket.id);
        if (p) {
          p.connectionAlive = false;
          if (room.currentToAct === room.players.indexOf(p)) {
            p.folded = true;
            p.hasActedInRound = true;
            if (everyoneActedOrAllIn(room)) {
              takeBetsToPot(room);
              if (room.stage === "river" || activePlayers(room).length <= 1) {
                finishHand(room);
              } else {
                advanceStage(room);
                resetRoundBets(room);
                room.currentToAct = nextIndexAlive(room, room.dealerIndex, { mustBeInHand: true });
                broadcastRoom(room);
              }
            } else {
              room.currentToAct = nextIndexAlive(room, room.currentToAct, { mustBeInHand: true });
              broadcastRoom(room);
            }
          } else {
            broadcastRoom(room);
          }
          maybeScheduleCpuTurn(room);
        }
      }
    });
  });

  /** ----------------- Helpers ----------------- **/

  function addOrRebindBySignature(room, socket, name, { forceNew = false, reclaim = false } = {}) {
    const clientKey = getClientKey(socket);
    const cleanName = String(name || "Player").slice(0, 18);

    const kickedByName = room.players.find(pl => pl.name === cleanName && pl.kicked);
    if (kickedByName) return { status: "kicked" };

    let candidate = room.players.find(
      (p) => !p.isCPU && p.clientKey === clientKey && p.connectionAlive === false && !p.kicked
    );

    if (candidate && !forceNew) {
      const sameName = candidate.name.toLowerCase() === cleanName.toLowerCase();
      if (sameName || reclaim) {
        candidate.id = socket.id;
        candidate.clientKey = clientKey;
        candidate.connectionAlive = true;
        return { status: "rejoined", player: candidate };
      }
      return { status: "ask-choice", payload: { existingName: candidate.name } };
    }

    const seat = room.players.length;
    const p = {
      id: socket.id,
      clientKey,
      isCPU: false,
      cpu: null,
      name: cleanName,
      chips: 0,
      seat,
      inHand: false,
      folded: false,
      hasActedInRound: false,
      bet: 0,
      hand: [],
      connectionAlive: true,
      kicked: false
    };
    room.players.push(p);
    return { status: "added", player: p };
  }

  function removePlayerByIndex(room, idx) {
    room.players.splice(idx, 1);
    room.players.forEach((p, i) => p.seat = i);
    if (room.dealerIndex >= room.players.length) room.dealerIndex = 0;
    if (room.currentToAct === idx) {
      room.currentToAct = nextIndexAlive(room, idx, { mustBeInHand: true });
    }
  }

  function startHand(room, startingChips) {
    clearCpuTimer(room);

    const eligNow = room.players.filter(p => !p.kicked && (p.connectionAlive !== false || p.isCPU) && p.chips > 0);
    if (eligNow.length < 2 && startingChips <= 0) {
      room.stage = "lobby";
      room.board = [];
      room.pot = 0;
      room.currentToAct = null;
      broadcastRoom(room);
      return;
    }

    room.stage = "preflop";
    room.board = [];
    room.pot = 0;
    room.deck = newDeck();

    if (startingChips > 0) {
      room.players.forEach(p => { if (!p.kicked && p.chips <= 0) p.chips = startingChips; });
    }

    const dealerOk = room.players[room.dealerIndex] && (room.players[room.dealerIndex].connectionAlive !== false || room.players[room.dealerIndex].isCPU);
    if (!dealerOk) {
      const newDealer = nextIndexAlive(room, (room.dealerIndex ?? -1), { mustBeInHand: false });
      room.dealerIndex = newDealer ?? 0;
    }

    dealToPlayers(room);
    sendPrivateHands(room);
    resetRoundBets(room);

    const sbIndex = nextIndexAlive(room, room.dealerIndex, { mustBeInHand: true });
    const bbIndex = sbIndex !== null ? nextIndexAlive(room, sbIndex, { mustBeInHand: true }) : null;

    if (sbIndex === null || bbIndex === null) {
      room.stage = "lobby";
      room.board = [];
      room.pot = 0;
      room.currentToAct = null;
      broadcastRoom(room);
      return;
    }

    postBlind(room, sbIndex, room.smallBlind);
    postBlind(room, bbIndex, room.bigBlind);
    room.lastRaiseTo = room.bigBlind;
    room.lastAggressor = bbIndex;

    room.currentToAct = nextIndexAlive(room, bbIndex, { mustBeInHand: true });

    broadcastRoom(room);
  }

  function sendPrivateHands(room){
    for(const p of room.players){
      try{
        if (p.isCPU) continue;
        if (p.inHand && p.hand && p.hand.length === 2) {
          if (p.id) nsp.to(p.id).emit("me:hand", { hand: p.hand });
        } else {
          if (p.id) nsp.to(p.id).emit("me:hand", { hand: [] });
        }
      } catch {}
    }
  }

  function postBlind(room, idx, amount) {
    const p = room.players[idx];
    if (!p) return false;
    const pay = Math.min(amount, p.chips);
    p.bet += pay;
    p.chips -= pay;
    return true;
  }

  function finishHand(room) {
    clearCpuTimer(room);

    const alive = activePlayers(room);
    if (alive.length === 1) {
      alive[0].chips += room.pot;
      nsp.to(room.code).emit("game:showdown", {
        winners: [{ name: alive[0].name, reason: "All others folded", win: room.pot }],
        hands: room.players.map(p => ({ name: p.name, hand: p.hand }))
      });
    } else {
      const results = [];
      for (const p of room.players) {
        if (!p.inHand || p.folded) continue;
        const seven = [...p.hand, ...room.board];
        const { score, combo } = best5of7(seven);
        results.push({ player: p, score, combo });
      }
      results.sort((a,b)=>compareScore(a.score,b.score)).reverse();
      const top = results[0];
      const tied = results.filter(r => compareScore(r.score, top.score) === 0);
      const share = Math.floor(room.pot / tied.length);
      const remainder = room.pot - share * tied.length;
      tied.forEach((r,i)=> r.player.chips += share + (i < remainder ? 1 : 0));

      nsp.to(room.code).emit("game:showdown", {
        winners: tied.map(r => ({ name: r.player.name, reason: rankString(r.score), win: share })),
        hands: room.players.map(p => ({ name: p.name, hand: p.hand }))
      });
    }

    room.dealerIndex = nextIndexAlive(room, room.dealerIndex, { mustBeInHand: false }) ?? 0;
    setTimeout(() => {
      const canContinue = room.players.filter(p =>
        p.chips > 0 && (p.connectionAlive !== false || p.isCPU) && !p.kicked
      ).length >= Math.max(room.minPlayers, 2);

      if (!canContinue) {
        room.stage = "lobby";
        room.board = [];
        room.pot = 0;
        room.currentToAct = null;
        broadcastRoom(room);
        return;
      }
      startHand(room, 0);
      broadcastRoom(room);
      maybeScheduleCpuTurn(room);
    }, 1200);
  }

  function applyHumanAction(room, idx, type, amount, socket){
    const p = room.players[idx];
    if (!p) return false;
    if (room.currentToAct !== idx) return false;

    amount = Number(amount) || 0;
    const minRaiseTo = Math.max(room.lastRaiseTo || room.bigBlind, room.bigBlind);

    if (type === "fold") {
      p.folded = true;
      p.hasActedInRound = true;
    } else if (type === "check") {
      if (p.bet !== room.lastRaiseTo) { socket.emit("room:error", "Cannot check, need to call or fold."); return false; }
      p.hasActedInRound = true;
    } else if (type === "call") {
      const toCall = Math.max(0, room.lastRaiseTo - p.bet);
      const pay = Math.min(toCall, p.chips);
      p.bet += pay;
      p.chips -= pay;
      p.hasActedInRound = true;
    } else if (type === "bet" || type === "raise") {
      const toRaiseTo = Math.max(amount, minRaiseTo);
      if (toRaiseTo <= room.lastRaiseTo) { socket.emit("room:error", "Raise must increase the bet."); return false; }
      const need = toRaiseTo - p.bet;
      const pay = Math.min(need, p.chips);
      p.bet += pay;
      p.chips -= pay;
      room.lastRaiseTo = p.bet;
      room.lastAggressor = idx;
      p.hasActedInRound = true;
    } else if (type === "allin") {
      if (p.chips <= 0) { socket.emit("room:error", "No chips."); return false; }
      p.bet += p.chips;
      p.chips = 0;
      if (p.bet > room.lastRaiseTo) {
        room.lastRaiseTo = p.bet;
        room.lastAggressor = idx;
      }
      p.hasActedInRound = true;
    } else {
      return false;
    }

    room.roundBetsTotal = room.players.reduce((s,pl)=>s+pl.bet,0);
    progressTurn(room, idx);
    return true;
  }

  function applyCpuAction(room, idx, type, amount){
    const p = room.players[idx];
    if (!p) return false;
    if (room.currentToAct !== idx) return false;

    amount = Number(amount) || 0;
    const minRaiseTo = Math.max(room.lastRaiseTo || room.bigBlind, room.bigBlind);

    if (type === "fold") {
      p.folded = true;
      p.hasActedInRound = true;
    } else if (type === "check") {
      if (p.bet !== room.lastRaiseTo) {
        const toCall = Math.max(0, room.lastRaiseTo - p.bet);
        const pay = Math.min(toCall, p.chips);
        p.bet += pay; p.chips -= pay; p.hasActedInRound = true;
      } else {
        p.hasActedInRound = true;
      }
    } else if (type === "call") {
      const toCall = Math.max(0, room.lastRaiseTo - p.bet);
      const pay = Math.min(toCall, p.chips);
      p.bet += pay; p.chips -= pay; p.hasActedInRound = true;
    } else if (type === "bet" || type === "raise") {
      const toRaiseTo = Math.max(amount, minRaiseTo);
      if (toRaiseTo <= room.lastRaiseTo) {
        const toCall = Math.max(0, room.lastRaiseTo - p.bet);
        const pay = Math.min(toCall, p.chips);
        p.bet += pay; p.chips -= pay; p.hasActedInRound = true;
      } else {
        const need = toRaiseTo - p.bet;
        const pay = Math.min(need, p.chips);
        p.bet += pay; p.chips -= pay;
        room.lastRaiseTo = p.bet;
        room.lastAggressor = idx;
        p.hasActedInRound = true;
      }
    } else if (type === "allin") {
      if (p.chips > 0) {
        p.bet += p.chips; p.chips = 0; p.hasActedInRound = true;
        if (p.bet > room.lastRaiseTo) { room.lastRaiseTo = p.bet; room.lastAggressor = idx; }
      } else {
        p.hasActedInRound = true;
      }
    } else {
      return false;
    }

    room.roundBetsTotal = room.players.reduce((s,pl)=>s+pl.bet,0);
    progressTurn(room, idx);
    return true;
  }

  function progressTurn(room, actedIdx){
    if (everyoneActedOrAllIn(room)) {
      takeBetsToPot(room);
      if (room.stage === "river" || activePlayers(room).length <= 1) {
        finishHand(room);
        return;
      } else {
        advanceStage(room);
        resetRoundBets(room);
        const first = nextIndexAlive(room, room.dealerIndex, { mustBeInHand: true });
        room.currentToAct = first;
      }
    } else {
      const nxt = nextIndexAlive(room, actedIdx, { mustBeInHand: true });
      room.currentToAct = nxt;
    }
  }
}
