/* 难度评估：用最简单策略（优先消除目标色）跑 N 局，统计通关率与目标完成度 */
const E = require('/tmp/mg-engine/engine.js');

const rows = 7;
const cols = 7;
const colorCount = 4;
const moveLimit = Number(process.env.MOVES || 22);
const NEED_BASE = Number(process.env.NEED_BASE || 22);
const NEED_RANGE = Number(process.env.NEED_RANGE || 9);
const TARGET_COUNT = Number(process.env.TARGETS || 2);

function buildTargets(seed) {
  const rng = E.createRng(seed ^ 0x9e3779b9);
  const colors = [0, 1, 2, 3];
  for (let i = colors.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = colors[i];
    colors[i] = colors[j];
    colors[j] = t;
  }
  return colors.slice(0, TARGET_COUNT).map((color, idx) => ({ color, need: NEED_BASE + ((seed >> (idx + 1)) % NEED_RANGE) }));
}

function bestMove(state, targets) {
  let best = null;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      for (const [dr, dc] of [[0, 1], [1, 0]]) {
        const r2 = r + dr;
        const c2 = c + dc;
        if (r2 >= rows || c2 >= cols) continue;
        const move = { r1: r, c1: c, r2, c2 };
        if (!E.isMatchMove(state.board, rows, cols, move)) continue;
        const res = E.applyMove(state, move, E.createRng(1));
        if (!res.ok) continue;
        const score = res.state.targets.reduce((s, t) => s + t.got, 0) * 100 + res.state.score;
        if (!best || score > best.score) best = { move, score };
      }
    }
  }
  return best ? best.move : null;
}

let wins = 0;
const ratios = [];
for (let i = 0; i < 60; i++) {
  const seed = 1000 + i * 7919;
  const spec = buildTargets(seed);
  const game = new E.MatchGame(seed, { rows, cols, colorCount, moveLimit, targetSpec: spec });
  while (game.state.status === 'playing') {
    const move = bestMove(game.state, spec);
    if (!move) break;
    const res = game.move(move);
    if (!res.ok) break;
  }
  const done = game.state.targets.reduce((s, t) => s + Math.min(t.got, t.need), 0);
  const need = game.state.targets.reduce((s, t) => s + t.need, 0);
  ratios.push(done / need);
  if (game.state.status === 'won') wins++;
}
const avg = ratios.reduce((a, b) => a + b, 0) / ratios.length;
console.log('通关率:', ((wins / ratios.length) * 100).toFixed(1) + '%', '平均目标完成度:', (avg * 100).toFixed(1) + '%');
