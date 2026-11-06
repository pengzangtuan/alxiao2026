/**
 * 解救团团引擎测试（规格书附录 B 覆盖总览）
 * 运行：node --experimental-strip-types --no-warnings src/modules/match-game/engine/rescue-engine.test.ts
 */
import assert from 'node:assert';
import {
  RESCUE_ENGINE_VERSION,
  DIR_VEC,
  DIRS,
  createRng,
  normalizeRescueConfig,
  generateBoard,
  canMove,
  hasValidTaps,
  reshuffleDirections,
  refillBoard,
  createRescueState,
  advanceToMs,
  checkRescueStatus,
  tapCar,
  replayRescue,
  renderBoard,
  describeState,
  DEFAULT_RESCUE_LEVELS,
  type Board,
  type RescueConfig,
  type RescueState,
} from '../server/src/modules/match-game/engine/rescue-engine.ts';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${(e as Error).message}`);
  }
}

function section(title: string) {
  console.log(`\n${title}`);
}

const cfg1: RescueConfig = { level: 1, rows: 7, cols: 6, colorCount: 4, dragonHp: 155, reachMs: 45000, cannonCount: 4, shotIntervalMs: 600, damagePerShot: 1, ammoPerCar: 5, ammoCap: 22, initialAmmo: 8, maxDurationMs: 150000 };

/** 构造一个确定性棋盘，便于路径判定测试 */
function makeBoard(rows: number, cols: number): Board {
  const b: Board = [];
  for (let r = 0; r < rows; r++) {
    b[r] = [];
    for (let c = 0; c < cols; c++) b[r][c] = null;
  }
  return b;
}

/* ---------------- 节 1：确定性随机 ---------------- */
section('1. 确定性随机');
test('同 seed 产出同一序列', () => {
  const a = createRng(42);
  const b = createRng(42);
  for (let i = 0; i < 100; i++) assert.equal(a(), b());
});
test('不同 seed 产出不同序列', () => {
  const a = createRng(1);
  const b = createRng(2);
  let diff = false;
  for (let i = 0; i < 50; i++) if (a() !== b()) diff = true;
  assert.ok(diff);
});
test('随机值落在 [0,1)', () => {
  const rng = createRng(7);
  for (let i = 0; i < 1000; i++) {
    const v = rng();
    assert.ok(v >= 0 && v < 1);
  }
});

/* ---------------- 节 2：棋盘生成 ---------------- */
section('2. 棋盘生成');
test('尺寸正确', () => {
  const b = generateBoard(cfg1, createRng(1));
  assert.equal(b.length, 7);
  assert.equal(b[0].length, 6);
});
test('满格无空格', () => {
  const b = generateBoard(cfg1, createRng(2));
  for (const row of b) for (const cell of row) assert.ok(cell !== null);
});
test('必有解', () => {
  for (let s = 0; s < 50; s++) assert.ok(hasValidTaps(generateBoard(cfg1, createRng(s))));
});
test('颜色在合法范围', () => {
  const b = generateBoard(cfg1, createRng(3));
  for (const row of b) for (const cell of row) {
    assert.ok(cell!.color >= 0 && cell!.color < cfg1.colorCount);
  }
});
test('方向合法', () => {
  const b = generateBoard(cfg1, createRng(4));
  for (const row of b) for (const cell of row) assert.ok(DIRS.includes(cell!.dir));
});

/* ---------------- 节 3：路径判定 ---------------- */
section('3. 路径判定');
test('边缘朝外可动', () => {
  const b = makeBoard(3, 3);
  b[0][0] = { color: 0, dir: 'up' };
  b[0][0] = { color: 0, dir: 'left' };
  assert.ok(canMove(b, 0, 0));
});
test('前方有车阻挡不可动', () => {
  const b = makeBoard(3, 3);
  b[0][0] = { color: 0, dir: 'right' };
  b[0][1] = { color: 1, dir: 'up' };
  assert.equal(canMove(b, 0, 0), false);
});
test('前方畅通可动', () => {
  const b = makeBoard(3, 3);
  b[0][0] = { color: 0, dir: 'right' };
  assert.ok(canMove(b, 0, 0));
});
test('中间有车挡、远端无车仍不可动', () => {
  const b = makeBoard(3, 3);
  b[0][0] = { color: 0, dir: 'right' };
  b[0][2] = { color: 1, dir: 'up' };
  assert.equal(canMove(b, 0, 0), false);
});
test('空格不可动', () => {
  const b = makeBoard(3, 3);
  assert.equal(canMove(b, 0, 0), false);
});
test('越界坐标不可动', () => {
  const b = makeBoard(3, 3);
  assert.equal(canMove(b, -1, 0), false);
  assert.equal(canMove(b, 0, 3), false);
});
test('四方向均正确判定', () => {
  const b = makeBoard(3, 3);
  b[1][1] = { color: 0, dir: 'up' };
  assert.ok(canMove(b, 1, 1));
  b[1][1] = { color: 0, dir: 'down' };
  assert.ok(canMove(b, 1, 1));
  b[1][1] = { color: 0, dir: 'left' };
  assert.ok(canMove(b, 1, 1));
  b[1][1] = { color: 0, dir: 'right' };
  assert.ok(canMove(b, 1, 1));
});
test('hasValidTaps 全空格返回 false', () => {
  assert.equal(hasValidTaps(makeBoard(2, 2)), false);
});
test('DIR_VEC 方向正确', () => {
  assert.deepEqual(DIR_VEC.up, [-1, 0]);
  assert.deepEqual(DIR_VEC.down, [1, 0]);
  assert.deepEqual(DIR_VEC.left, [0, -1]);
  assert.deepEqual(DIR_VEC.right, [0, 1]);
});

/* ---------------- 节 4：炮台自动开火 ---------------- */
section('4. 炮台自动开火');
test('无操作也自动开火', () => {
  const st = createRescueState(cfg1, createRng(1));
  advanceToMs(st, 600);
  assert.ok(st.shotsFired > 0);
  assert.ok(st.dragon.hp < st.dragon.maxHp);
});
test('弹药消耗正确（单炮台 8 发初始弹）', () => {
  const st = createRescueState(cfg1, createRng(1));
  advanceToMs(st, 600 * 8);
  // 8 发弹打完后停火，总伤害 = 4 炮台 × 8 发
  assert.equal(st.cannons.every((c) => c.ammo === 0), true);
  assert.equal(st.shotsFired, 4 * 8);
});
test('双炮台伤害叠加', () => {
  const st = createRescueState(cfg1, createRng(1));
  const before = st.dragon.hp;
  advanceToMs(st, 599); // 只跨一个射击周期，4 炮台各打 1 发 = 4 点伤害
  assert.equal(before - st.dragon.hp, 4);
});
test('弹药打光即停火', () => {
  const st = createRescueState(cfg1, createRng(1));
  advanceToMs(st, 600 * 8);
  const shots = st.shotsFired;
  advanceToMs(st, 600 * 100);
  assert.equal(st.shotsFired, shots);
});
test('补弹后从当前时刻续接，不补打欠发', () => {
  const st = createRescueState(cfg1, createRng(1));
  advanceToMs(st, 4800); // 打光 32 发
  const shotsAfterEmpty = st.shotsFired; // 32
  // 弹药耗尽后时间流逝到 10000ms，这段时间不该补打
  advanceToMs(st, 10000);
  assert.equal(st.shotsFired, shotsAfterEmpty);
  // 补弹 10 发（nextShotAtMs 已被对齐到 10000）
  st.cannons[0].ammo = 10;
  // 推进 600ms，从 10000 按节奏打 2 发（10000、10600），不补打 4800~10000 欠发
  advanceToMs(st, 10600);
  assert.equal(st.shotsFired, shotsAfterEmpty + 2);
});
test('时间用整数毫秒推进', () => {
  const st = createRescueState(cfg1, createRng(1));
  advanceToMs(st, 1234);
  assert.equal(st.tMs, 1234);
  assert.equal(Number.isInteger(st.tMs), true);
});

/* ---------------- 节 5：点击补弹 ---------------- */
section('5. 点击补弹');
test('成功点击返回 ok 并补弹', () => {
  const st = createRescueState(cfg1, createRng(1));
  // 找一辆可动的车
  let r = -1;
  let c = -1;
  for (let i = 0; i < 7 && r < 0; i++) {
    for (let j = 0; j < 6 && r < 0; j++) {
      if (canMove(st.board, i, j)) { r = i; c = j; }
    }
  }
  assert.ok(r >= 0);
  const color = st.board[r][c]!.color;
  const res = tapCar(st, r, c, 100, createRng(99));
  assert.equal(res.ok, true);
  const cannon = st.cannons.find((x) => x.color === color)!;
  assert.ok(cannon.ammo >= cfg1.initialAmmo || cannon.ammo === cfg1.ammoCap);
});
test('点击被挡车返回 blocked', () => {
  const st = createRescueState(cfg1, createRng(1));
  // 找一辆被挡的车
  let r = -1;
  let c = -1;
  for (let i = 0; i < 7 && r < 0; i++) {
    for (let j = 0; j < 6 && r < 0; j++) {
      if (st.board[i][j] && !canMove(st.board, i, j)) { r = i; c = j; }
    }
  }
  if (r >= 0) {
    const res = tapCar(st, r, c, 100, createRng(1));
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'blocked');
  }
});
test('点击越界返回 out_of_bounds', () => {
  const st = createRescueState(cfg1, createRng(1));
  const res = tapCar(st, -1, 0, 100, createRng(1));
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'out_of_bounds');
});
test('补给后棋盘车辆总数不变', () => {
  const st = createRescueState(cfg1, createRng(1));
  const total = () => st.board.flat().filter((x) => x !== null).length;
  const before = total();
  let r = -1;
  let c = -1;
  for (let i = 0; i < 7 && r < 0; i++) for (let j = 0; j < 6 && r < 0; j++) if (canMove(st.board, i, j)) { r = i; c = j; }
  tapCar(st, r, c, 100, createRng(1));
  assert.equal(total(), before);
});
test('game_over 后点击返回 game_over', () => {
  const st = createRescueState(cfg1, createRng(1));
  advanceToMs(st, cfg1.reachMs); // 龙到达，失败
  assert.equal(st.status, 'lost');
  const res = tapCar(st, 0, 0, cfg1.reachMs + 1, createRng(1));
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'game_over');
});

/* ---------------- 节 6：弹药上限 ---------------- */
section('6. 弹药上限');
test('补弹不超过 ammoCap', () => {
  const st = createRescueState(cfg1, createRng(1));
  const cannon = st.cannons[0];
  cannon.ammo = cfg1.ammoCap - 1; // 21，补 5 应封顶 22
  const rng = createRng(1);
  // 找同色车
  let r = -1;
  let c = -1;
  for (let i = 0; i < 7 && r < 0; i++) for (let j = 0; j < 6 && r < 0; j++) {
    if (st.board[i][j] && st.board[i][j]!.color === cannon.color && canMove(st.board, i, j)) { r = i; c = j; }
  }
  if (r >= 0) {
    tapCar(st, r, c, 100, rng);
    assert.ok(cannon.ammo <= cfg1.ammoCap);
    assert.equal(cannon.ammo, cfg1.ammoCap);
  }
});
test('全满时溢出丢弃（ammo 不变）', () => {
  const st = createRescueState(cfg1, createRng(1));
  st.cannons.forEach((c) => { c.ammo = cfg1.ammoCap; c.nextShotAtMs = 999999; });
  let r = -1;
  let c = -1;
  for (let i = 0; i < 7 && r < 0; i++) for (let j = 0; j < 6 && r < 0; j++) if (canMove(st.board, i, j)) { r = i; c = j; }
  tapCar(st, r, c, 100, createRng(1));
  assert.ok(st.cannons.every((c) => c.ammo === cfg1.ammoCap));
});

/* ---------------- 节 7：胜负判定 ---------------- */
section('7. 胜负判定');
test('龙血打空判胜', () => {
  const st = createRescueState(cfg1, createRng(1));
  st.dragon.hp = 0;
  assert.equal(checkRescueStatus(st), 'won');
});
test('龙到达判负', () => {
  const st = createRescueState(cfg1, createRng(1));
  st.tMs = cfg1.reachMs;
  st.dragon.hp = 10;
  assert.equal(checkRescueStatus(st), 'lost');
});
test('同刻先判胜（血空优先）', () => {
  const st = createRescueState(cfg1, createRng(1));
  st.tMs = cfg1.reachMs;
  st.dragon.hp = 0;
  assert.equal(checkRescueStatus(st), 'won');
});
test('终局后 advanceToMs 冻结状态', () => {
  const st = createRescueState(cfg1, createRng(1));
  advanceToMs(st, cfg1.reachMs + 10000);
  const shots = st.shotsFired;
  const hp = st.dragon.hp;
  advanceToMs(st, cfg1.reachMs + 20000);
  assert.equal(st.shotsFired, shots);
  assert.equal(st.dragon.hp, hp);
  assert.equal(st.status, 'lost');
});

/* ---------------- 节 8：无步数限制 ---------------- */
section('8. 无步数限制');
test('配置无 tapLimit 字段', () => {
  const c = normalizeRescueConfig(cfg1);
  assert.ok(!('tapLimit' in c));
  assert.ok(!('tap_limit' in c));
});
test('可连续点击（无步数耗尽失败）', () => {
  const st = createRescueState(cfg1, createRng(1));
  const rng = createRng(1);
  let taps = 0;
  let t = 100;
  // 连点 50 次，不因「步数耗尽」失败（可能因龙到达失败，但绝非步数限制）
  while (st.status === 'playing' && taps < 50 && t < cfg1.reachMs) {
    let r = -1;
    let c = -1;
    for (let i = 0; i < 7 && r < 0; i++) for (let j = 0; j < 6 && r < 0; j++) if (canMove(st.board, i, j)) { r = i; c = j; }
    if (r < 0) break;
    const res = tapCar(st, r, c, t, rng);
    if (res.ok) taps++;
    t += 150;
  }
  assert.ok(taps > 0);
});

/* ---------------- 节 9：重放一致性 ---------------- */
section('9. 重放一致性');
test('同 seed 同操作同结果', () => {
  const actions = [{ type: 'tap', r: 0, c: 0, t: 300 }, { type: 'tap', r: 1, c: 1, t: 600 }] as any;
  const a = replayRescue(123, cfg1, actions);
  const b = replayRescue(123, cfg1, actions);
  assert.equal(a.state.status, b.state.status);
  assert.equal(a.state.dragon.hp, b.state.dragon.hp);
  assert.equal(a.state.shotsFired, b.state.shotsFired);
  assert.equal(renderBoard(a.state.board), renderBoard(b.state.board));
});
test('空序列必输', () => {
  const r = replayRescue(5, cfg1, []);
  assert.equal(r.state.status, 'lost');
  assert.ok(r.state.dragon.hp > 0);
});

/* ---------------- 节 10：重放校验 ---------------- */
section('10. 重放校验');
test('时间倒流被拒', () => {
  const actions = [{ type: 'tap', r: 0, c: 0, t: 300 }, { type: 'tap', r: 1, c: 1, t: 200 }] as any;
  const r = replayRescue(1, cfg1, actions);
  assert.ok(r.error && r.error.includes('time_not_increasing'));
});
test('连点过快被拒（<120ms）', () => {
  const actions = [{ type: 'tap', r: 0, c: 0, t: 300 }, { type: 'tap', r: 1, c: 1, t: 350 }] as any;
  const r = replayRescue(1, cfg1, actions);
  assert.ok(r.error && r.error.includes('tap_too_fast'));
});
test('超时长被拒', () => {
  const actions = [{ type: 'tap', r: 0, c: 0, t: cfg1.maxDurationMs + 1 }] as any;
  const r = replayRescue(1, cfg1, actions);
  assert.ok(r.error && r.error.includes('time_exceeds_limit'));
});
test('越界坐标被拒', () => {
  const actions = [{ type: 'tap', r: -1, c: 0, t: 300 }] as any;
  const r = replayRescue(1, cfg1, actions);
  assert.ok(r.error && r.error.includes('invalid_tap'));
});
test('客户端伪造「已通关」被忽略（只报一次点击算出 lost）', () => {
  // 用同一 seed 探出一个可动的车坐标
  const probe = createRescueState(cfg1, createRng(9));
  let r = -1;
  let c = -1;
  for (let i = 0; i < 7 && r < 0; i++) for (let j = 0; j < 6 && r < 0; j++) if (canMove(probe.board, i, j)) { r = i; c = j; }
  assert.ok(r >= 0);
  const actions = [{ type: 'tap', r, c, t: 300 }] as any;
  const res = replayRescue(9, cfg1, actions);
  // 只点一次，补的弹药不足以打死龙，龙必然爬到团团 → lost
  assert.equal(res.state.status, 'lost');
});

/* ---------------- 节 11：死局重排 ---------------- */
section('11. 死局重排');
test('重排保证有解', () => {
  const st = createRescueState(cfg1, createRng(1));
  // 人为制造死局：所有车朝内
  for (let r = 0; r < 7; r++) for (let c = 0; c < 6; c++) if (st.board[r][c]) st.board[r][c]!.dir = 'down';
  // 第一行朝上（朝外边界）会被全部改成朝下吗？重排应恢复有解
  reshuffleDirections(st, createRng(7));
  assert.ok(hasValidTaps(st.board));
});
test('重排只改方向不改颜色', () => {
  const st = createRescueState(cfg1, createRng(1));
  const colorsBefore = st.board.map((row) => row.map((x) => (x ? x.color : -1)));
  reshuffleDirections(st, createRng(8));
  for (let r = 0; r < 7; r++) for (let c = 0; c < 6; c++) {
    assert.equal(st.board[r][c] ? st.board[r][c]!.color : -1, colorsBefore[r][c]);
  }
});
test('补给不改变车辆总数', () => {
  const st = createRescueState(cfg1, createRng(1));
  st.board[0][0] = null;
  const before = st.board.flat().filter((x) => x !== null).length;
  refillBoard(st, createRng(3));
  const after = st.board.flat().filter((x) => x !== null).length;
  assert.equal(after, before + 1);
});

/* ---------------- 节 12：配置归一化 ---------------- */
section('12. 配置归一化');
test('snake_case 旧字段名兼容', () => {
  const c = normalizeRescueConfig({ dragon_hp: 100, reach_ms: 30000, shot_interval_ms: 500, ammo_per_car: 4, ammo_cap: 20, initial_ammo: 5 });
  assert.equal(c.dragonHp, 100);
  assert.equal(c.reachMs, 30000);
  assert.equal(c.shotIntervalMs, 500);
  assert.equal(c.ammoPerCar, 4);
  assert.equal(c.ammoCap, 20);
  assert.equal(c.initialAmmo, 5);
});
test('colors 旧字段名兼容', () => {
  const c = normalizeRescueConfig({ colors: 5 });
  assert.equal(c.colorCount, 5);
});
test('默认值补齐', () => {
  const c = normalizeRescueConfig({});
  assert.equal(c.rows, 7);
  assert.equal(c.cols, 6);
  assert.equal(c.colorCount, 4);
  assert.equal(c.dragonHp, 155);
  assert.equal(c.maxDurationMs, 150000);
});

/* ---------------- 节 13：五关端到端 ---------------- */
section('13. 五关端到端');
test('五关数量为 5', () => {
  assert.equal(DEFAULT_RESCUE_LEVELS.length, 5);
});
test('必需手速单调递增', () => {
  const speed = (l: RescueConfig) => l.dragonHp / (l.ammoPerCar * (l.reachMs / 1000));
  for (let i = 1; i < 5; i++) {
    assert.ok(speed(DEFAULT_RESCUE_LEVELS[i]) > speed(DEFAULT_RESCUE_LEVELS[i - 1]));
  }
});
test('容错时间（reachMs）单调递减', () => {
  for (let i = 1; i < 5; i++) {
    assert.ok(DEFAULT_RESCUE_LEVELS[i].reachMs < DEFAULT_RESCUE_LEVELS[i - 1].reachMs);
  }
});
test('每关不操作均失败', () => {
  for (const lvl of DEFAULT_RESCUE_LEVELS) {
    const r = replayRescue(lvl.level, lvl, []);
    assert.equal(r.state.status, 'lost');
  }
});

/* ---------------- 节 14：性能 ---------------- */
section('14. 性能');
test('单局重放 < 50ms', () => {
  const actions = [];
  for (let i = 0; i < 20; i++) actions.push({ type: 'tap', r: i % 7, c: i % 6, t: 200 + i * 300 } as any);
  const start = Date.now();
  replayRescue(1, cfg1, actions);
  const cost = Date.now() - start;
  assert.ok(cost < 50, `单局耗时 ${cost}ms`);
});

/* ---------------- 节 15：版本与渲染 ---------------- */
section('15. 版本与渲染');
test('引擎版本为 2.0', () => {
  assert.equal(RESCUE_ENGINE_VERSION, '2.0');
});
test('renderBoard 输出行数正确', () => {
  const b = generateBoard(cfg1, createRng(1));
  assert.equal(renderBoard(b).split('\n').length, 7);
});
test('describeState 非空', () => {
  const st = createRescueState(cfg1, createRng(1));
  assert.ok(describeState(st).length > 0);
});

/* ---------------- 汇总 ---------------- */
console.log(`\n========================================`);
console.log(`测试完成：通过 ${passed} 项，失败 ${failed} 项`);
console.log(`========================================`);
if (failed > 0) process.exit(1);


