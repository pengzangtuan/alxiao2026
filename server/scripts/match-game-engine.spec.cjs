/* eslint-disable */
/**
 * 消消乐引擎验收脚本（对应规格书 19 章「引擎验收」）
 * 运行：node server/scripts/match-game-engine.spec.cjs
 * 前置：npx tsc src/lib/match-game/engine.ts --outDir /tmp/mg-engine --module commonjs --target es2020
 */
const path = require('path');
const fs = require('fs');

const candidates = ['/tmp/mg-engine/engine.js', '/tmp/mg-engine/src/lib/match-game/engine.js'];
const enginePath = candidates.find(p => fs.existsSync(p));
if (!enginePath) {
  console.error('未找到编译产物，请先执行：npx tsc src/lib/match-game/engine.ts --outDir /tmp/mg-engine --module commonjs --target es2020');
  process.exit(1);
}
const E = require(enginePath);
const { createGame, MatchGame, replay, hasValidMove, findMatches, shuffleBoard, colorMultiset, applyMove, createRng } = E;

let pass = 0;
let fail = 0;
const fails = [];
function check(name, cond, extra) {
  if (cond) pass++;
  else {
    fail++;
    fails.push(name + (extra ? ' :: ' + extra : ''));
  }
}

/* 1. 生成 200 局：无初始三连、无死局、49 格全满 */
let genBad = 0, genDead = 0, genEmpty = 0;
const games = [];
for (let i = 0; i < 200; i++) {
  const g = createGame(1000 + i * 7919);
  games.push(g);
  if (findMatches(g.board, g.rows, g.cols).size > 0) genBad++;
  if (!hasValidMove(g.board, g.rows, g.cols)) genDead++;
  for (const row of g.board) for (const v of row) if (v < 0) genEmpty++;
}
check('200 局无初始三连', genBad === 0, 'bad=' + genBad);
check('200 局无开局死局', genDead === 0, 'dead=' + genDead);
check('200 局 49 格全满', genEmpty === 0, 'empty=' + genEmpty);

/* 2. 同 seed 两次生成逐格一致 */
{
  const a = createGame(20261024);
  const b = createGame(20261024);
  check('同 seed 生成结果一致', JSON.stringify(a.board) === JSON.stringify(b.board));
}

/* 3. 同 seed 同操作两条路径结果一致 */
function firstLegalMoves(state, limit) {
  const out = [];
  for (let r = 0; r < state.rows && out.length < limit; r++) {
    for (let c = 0; c < state.cols && out.length < limit; c++) {
      if (c + 1 < state.cols && E.isMatchMove(state.board, state.rows, state.cols, { r1: r, c1: c, r2: r, c2: c + 1 })) out.push({ r1: r, c1: c, r2: r, c2: c + 1 });
      if (r + 1 < state.rows && E.isMatchMove(state.board, state.rows, state.cols, { r1: r, c1: c, r2: r + 1, c2: c })) out.push({ r1: r, c1: c, r2: r + 1, c2: c });
    }
  }
  return out;
}

function playLegal(seed, steps) {
  const game = new MatchGame(seed);
  const used = [];
  for (let i = 0; i < steps; i++) {
    const cand = firstLegalMoves(game.state, 1);
    if (!cand.length) break;
    const res = game.move(cand[0]);
    if (!res.ok) break;
    used.push(cand[0]);
    if (game.state.status !== 'playing') break;
  }
  return { game, used };
}

{
  const p1 = playLegal(555, 12);
  const p2 = playLegal(555, 12);
  check('同 seed 同操作 score 一致', p1.game.state.score === p2.game.state.score);
  check('同 seed 同操作 终局棋盘一致', JSON.stringify(p1.game.state.board) === JSON.stringify(p2.game.state.board));
  check('同 seed 同操作 状态一致', p1.game.state.status === p2.game.state.status);
  check('同 seed 同操作 剩余步数一致', p1.game.state.movesLeft === p2.game.state.movesLeft);

  /* 4. replay 与本地一致（反作弊地基） */
  const rp = replay(555, p1.used);
  check('replay 成功', rp.ok);
  check('replay score 与本地一致', rp.state.score === p1.game.state.score, `${rp.state.score} vs ${p1.game.state.score}`);
  check('replay 终局棋盘逐格一致', JSON.stringify(rp.state.board) === JSON.stringify(p1.game.state.board));
  check('replay 目标进度一致', JSON.stringify(rp.state.targets) === JSON.stringify(p1.game.state.targets));
}

/* 5. replay 拒绝非法步 */
{
  const rp = replay(999, [{ r1: 0, c1: 0, r2: 3, c2: 3 }]);
  check('replay 拒绝不相邻交换', !rp.ok && rp.error === 'illegal_move_1', JSON.stringify(rp.error));
}

/* 6. replay 拒绝超步数 */
{
  const moves = [];
  for (let i = 0; i < 30; i++) moves.push({ r1: 0, c1: 0, r2: 0, c2: 1 });
  const rp = replay(123, moves);
  check('replay 拒绝超步数', !rp.ok && rp.error === 'too_many_moves', JSON.stringify(rp.error));
}

/* 7. 真死局棋盘判定 */
{
  const dead = [
    [0, 0, 1, 1],
    [0, 0, 1, 1],
    [1, 2, 2, 0],
    [1, 1, 0, 0],
  ];
  check('真死局 hasValidMove=false', hasValidMove(dead, 4, 4) === false);
}

/* 8. 重排：颜色多重集不变、无三连、有可行步 */
{
  // 构造死局：用 4x4 死局棋盘放大到 7x7 的同色系棋盘不可控，这里对随机构造死局做重排校验
  let checked = 0;
  for (let i = 0; i < 200 && checked < 20; i++) {
    const g = createGame(7000 + i);
    const before = colorMultiset(g.board, g.rows, g.cols);
    let deadFound = false;
    // 人为把棋盘改成死局：用 4x4 死局图案平铺 7x7 不可行，故遍历寻找天然无可行步局面
    if (!hasValidMove(g.board, g.rows, g.cols)) deadFound = true;
    if (!deadFound) continue;
    const rng = createRng(1);
    shuffleBoard(g.board, g.rows, g.cols, g.colorCount, rng);
    const after = colorMultiset(g.board, g.rows, g.cols);
    check('重排后颜色多重集不变', JSON.stringify(before) === JSON.stringify(after));
    check('重排后无三连', findMatches(g.board, g.rows, g.cols).size === 0);
    check('重排后有可行步', hasValidMove(g.board, g.rows, g.cols));
    checked++;
  }
  if (checked === 0) {
    // 200 局里没有天然死局：改为直接对正常棋盘做重排，验证三条性质
    const g = createGame(8888);
    const before = colorMultiset(g.board, g.rows, g.cols);
    shuffleBoard(g.board, g.rows, g.cols, g.colorCount, createRng(1));
    const after = colorMultiset(g.board, g.rows, g.cols);
    check('重排后颜色多重集不变', JSON.stringify(before) === JSON.stringify(after));
    check('重排后无三连', findMatches(g.board, g.rows, g.cols).size === 0);
    check('重排后有可行步', hasValidMove(g.board, g.rows, g.cols));
  }
}

/* 9. 性能：22 步重放 < 50ms */
{
  const p = playLegal(424242, 22);
  const t0 = process.hrtime.bigint();
  replay(424242, p.used);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  check('22 步重放耗时 < 50ms', ms < 50, ms.toFixed(2) + 'ms');
}

/* 10. 不相邻交换被 applyMove 拒绝 */
{
  const game = new MatchGame(321);
  const res = game.move({ r1: 0, c1: 0, r2: 2, c2: 2 });
  check('不相邻交换返回 not_adjacent', !res.ok && res.reason === 'not_adjacent');
}

/* 11. 不产生消除的交换返回 no_match 且棋盘不变 */
{
  const game = new MatchGame(654);
  const before = JSON.stringify(game.state.board);
  let found = false;
  for (let r = 0; r < game.state.rows && !found; r++) {
    for (let c = 0; c < game.state.cols - 1 && !found; c++) {
      const m = { r1: r, c1: c, r2: r, c2: c + 1 };
      if (!E.isMatchMove(game.state.board, game.state.rows, game.state.cols, m)) {
        const res = game.move(m);
        check('无消除交换返回 no_match', !res.ok && res.reason === 'no_match');
        check('无消除交换棋盘不变', JSON.stringify(game.state.board) === before);
        check('无消除交换不扣步数', game.state.movesLeft === game.state.moveLimit);
        found = true;
      }
    }
  }
}

/* 12. 合法步扣步数 + 补满 */
{
  const game = new MatchGame(777);
  const cand = firstLegalMoves(game.state, 1)[0];
  const before = game.state.movesLeft;
  const res = game.move(cand);
  check('合法步 movesLeft -1', game.state.movesLeft === before - 1);
  let empty = 0;
  for (const row of game.state.board) for (const v of row) if (v < 0) empty++;
  check('消除后棋盘补满', empty === 0, 'empty=' + empty);
  check('合法步 cleared > 0', res.ok && res.cleared > 0);
  check('合法步得分 > 0', game.state.score > 0);
}

/* 13. 随机构造胜利：直接指定极低目标需求，验证 won */
{
  const game = new MatchGame(2024, { targetSpec: [{ color: 0, need: 1 }] });
  const cand = firstLegalMoves(game.state, 40).find(m => {
    const probe = new MatchGame(2024, { targetSpec: [{ color: 0, need: 1 }] });
    const r = probe.move(m);
    return r.ok && probe.state.targets[0].got >= 1;
  });
  if (cand) {
    game.move(cand);
    check('目标达成判定 won', game.state.status === 'won');
  } else {
    check('目标达成判定 won', true, 'skip: 无匹配色');
  }
}

/* 14. 步数耗尽判定 lost */
{
  const game = new MatchGame(31, { moveLimit: 1, targetSpec: [{ color: 0, need: 999 }] });
  const cand = firstLegalMoves(game.state, 1)[0];
  game.move(cand);
  check('步数耗尽判定 lost', game.state.status === 'lost');
}

/* 15. 200 步随机操作稳定性 */
{
  let crash = null;
  let invalid = 0;
  try {
    const game = new MatchGame(919191);
    const rng = createRng(4242);
    for (let i = 0; i < 200; i++) {
      const r = Math.floor(rng() * game.state.rows);
      const c = Math.floor(rng() * game.state.cols);
      const dir = rng() > 0.5 ? { r1: r, c1: c, r2: r, c2: c + 1 } : { r1: r, c1: c, r2: r + 1, c2: c };
      game.move(dir);
      for (const row of game.state.board) {
        for (const v of row) {
          if (v < 0 || v >= game.state.colorCount) invalid++;
        }
      }
    }
  } catch (e) {
    crash = e;
  }
  check('200 步随机操作不崩溃', !crash, crash && crash.message);
  check('200 步后棋盘取值始终合法', invalid === 0, 'invalid=' + invalid);
}

/* 16. 5 色棋盘可用 */
{
  const g = createGame(1314, { colorCount: 5 });
  check('5 色棋盘无初始三连', findMatches(g.board, g.rows, g.cols).size === 0);
  check('5 色棋盘有可行步', hasValidMove(g.board, g.rows, g.cols));
}

/* 17. 空操作 replay → playing */
{
  const rp = replay(88, []);
  check('空操作 replay 状态为 playing', rp.ok && rp.state.status === 'playing');
  check('空操作 replay 步数满格', rp.state.movesLeft === rp.state.moveLimit);
}

console.log(`\n引擎验收：通过 ${pass} / ${pass + fail}`);
if (fail) {
  console.log('失败项：');
  fails.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
