/* 消消乐接口联调脚本：结算 + 领奖 */
const E = require('/tmp/mg-engine/engine.js');

const BASE = 'http://localhost:3000/api/match-game';
const sessionId = process.argv[2];
const seed = Number(process.argv[3]);
const userId = process.argv[4] || 'test_u1';

const cfg = {
  rows: 7,
  cols: 7,
  colorCount: 4,
  moveLimit: 22,
  targetSpec: [
    { color: 1, need: 3 },
    { color: 0, need: 3 },
  ],
};

function findWinningMoves() {
  const moves = [];
  const rng = E.createRng(seed);
  let st = E.createGame(seed, cfg);
  // 贪心：反复找到第一个合法交换并提交，直到通关或用完步数
  for (let guard = 0; guard < 60; guard++) {
    if (st.status !== 'playing') break;
    let chosen = null;
    outer: for (let r = 0; r < cfg.rows; r++) {
      for (let c = 0; c < cfg.cols; c++) {
        for (const [dr, dc] of [[0, 1], [1, 0]]) {
          const r2 = r + dr;
          const c2 = c + dc;
          if (r2 >= cfg.rows || c2 >= cfg.cols) continue;
          const move = { r1: r, c1: c, r2, c2 };
          if (E.isMatchMove(st.board, cfg.rows, cfg.cols, move)) {
            chosen = move;
            break outer;
          }
        }
      }
    }
    if (!chosen) break;
    const res = E.applyMove(st, chosen, rng);
    if (!res.ok) break;
    st = res.state;
    moves.push(chosen);
  }
  return { moves, state: st };
}

(async () => {
  const { moves, state } = findWinningMoves();
  console.log('本地重放:', state.status, 'score=', state.score, 'moves=', moves.length, 'targets=', JSON.stringify(state.targets.map(t => ({ c: t.color, got: t.got, need: t.need }))));

  const settleRes = await fetch(`${BASE}/sessions/${sessionId}/settle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: userId, moves, durationMs: 32000, claimedScore: state.score, claimedStatus: state.status }),
  });
  const settle = await settleRes.json();
  console.log('结算接口:', settleRes.status, JSON.stringify(settle).slice(0, 400));

  const drawRes = await fetch(`${BASE}/sessions/${sessionId}/draw`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: userId, mode: 'blindbox' }),
  });
  const draw = await drawRes.json();
  console.log('领奖接口:', drawRes.status, JSON.stringify(draw).slice(0, 600));

  const dupRes = await fetch(`${BASE}/sessions/${sessionId}/draw`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: userId, mode: 'blindbox' }),
  });
  console.log('重复领奖:', dupRes.status, JSON.stringify(await dupRes.json()).slice(0, 200));

  const recRes = await fetch(`${BASE}/records?user_id=${userId}`);
  const rec = await recRes.json();
  console.log('记录接口:', recRes.status, 'total=', rec.data?.total, 'first=', JSON.stringify(rec.data?.list?.[0] || null).slice(0, 200));
})();
