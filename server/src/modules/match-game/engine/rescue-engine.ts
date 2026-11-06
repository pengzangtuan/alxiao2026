/**
 * 解救团团（Rescue Tuan）实时防守游戏引擎
 *
 * 玩法内核：Parking Jam 车辆调度 + 实时塔防
 * - 炮台自动开火（★1）
 * - 龙颜色无需对应炮台（★2）
 * - 无步数限制（★3）
 * - 龙爬到团团面前即失败（★4）
 *
 * 时间驱动：状态完全由「事件时间戳」解析求出，不依赖逐帧累加，
 * 因此服务端可用「时间解析式重放」做反作弊校验。
 */

export const RESCUE_ENGINE_VERSION = '2.0';

export type Direction = 'up' | 'down' | 'left' | 'right';

export const DIR_VEC: Record<Direction, readonly [number, number]> = {
  up: [-1, 0],
  down: [1, 0],
  left: [0, -1],
  right: [0, 1],
};

export const DIRS: readonly Direction[] = ['up', 'down', 'left', 'right'];

/** 棋盘格：一辆带箭头的小车（color 为颜色索引，dir 为朝向） */
export interface CarCell {
  color: number;
  dir: Direction;
}

export type Board = (CarCell | null)[][];

export interface Cannon {
  color: number;
  ammo: number;
  unlocked: boolean;
  nextShotAtMs: number;
}

export interface Dragon {
  hp: number;
  maxHp: number;
}

export interface RescueConfig {
  level: number;
  rows: number;
  cols: number;
  colorCount: number;
  dragonHp: number;
  reachMs: number;
  cannonCount: number;
  shotIntervalMs: number;
  damagePerShot: number;
  ammoPerCar: number;
  ammoCap: number;
  initialAmmo: number;
  maxDurationMs: number;
}

export interface TapAction {
  type: 'tap';
  r: number;
  c: number;
  t: number;
}

export type RescueStatus = 'playing' | 'won' | 'lost';

export interface RescueState {
  cfg: RescueConfig;
  board: Board;
  cannons: Cannon[];
  dragon: Dragon;
  tMs: number;
  status: RescueStatus;
  moveLog: TapAction[];
  shotsFired: number;
  carsCleared: number;
}

export interface TapResult {
  ok: boolean;
  reason?: string;
}

export interface ReplayOptions {
  minTapGapMs?: number;
}

export interface ReplayResult {
  state: RescueState;
  error?: string;
}

/** mulberry32 确定性伪随机：同 seed 永远产出同一序列 */
export function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return function () {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 配置归一化：兼容旧字段名（snake_case）并补齐默认值，绝不含 tapLimit */
export function normalizeRescueConfig(raw: any): RescueConfig {
  const r = raw || {};
  return {
    level: Math.max(1, Number(r.level) || 1),
    rows: Math.max(2, Number(r.rows) || 7),
    cols: Math.max(2, Number(r.cols) || 6),
    colorCount: Math.max(2, Number(r.colorCount) || Number(r.colors) || 4),
    dragonHp: Math.max(1, Number(r.dragonHp) || Number(r.dragon_hp) || 155),
    reachMs: Math.max(1000, Number(r.reachMs) || Number(r.reach_ms) || 45000),
    cannonCount: Math.max(1, Number(r.cannonCount) || Number(r.cannons) || 4),
    shotIntervalMs: Math.max(1, Number(r.shotIntervalMs) || Number(r.shot_interval_ms) || 600),
    damagePerShot: Math.max(1, Number(r.damagePerShot) || Number(r.damage_per_shot) || 1),
    ammoPerCar: Math.max(1, Number(r.ammoPerCar) || Number(r.ammo_per_car) || 5),
    ammoCap: Math.max(1, Number(r.ammoCap) || Number(r.ammo_cap) || 22),
    initialAmmo: Math.max(0, Number(r.initialAmmo) || Number(r.initial_ammo) || 8),
    maxDurationMs: Math.max(1000, Number(r.maxDurationMs) || Number(r.max_duration_ms) || 150000),
  };
}

/** 车辆沿箭头方向一路开出棋盘才算可动：前方（含沿途）有车阻挡则不可动 */
export function canMove(board: Board, r: number, c: number): boolean {
  const rows = board.length;
  const cols = rows > 0 ? board[0].length : 0;
  if (r < 0 || r >= rows || c < 0 || c >= cols) return false;
  const car = board[r][c];
  if (!car) return false;
  const [dr, dc] = DIR_VEC[car.dir];
  let nr = r + dr;
  let nc = c + dc;
  while (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
    if (board[nr][nc] !== null) return false;
    nr += dr;
    nc += dc;
  }
  return true;
}

/** 棋盘上是否存在至少一辆可开走的车 */
export function hasValidTaps(board: Board): boolean {
  for (let r = 0; r < board.length; r++) {
    for (let c = 0; c < board[0].length; c++) {
      if (board[r][c] && canMove(board, r, c)) return true;
    }
  }
  return false;
}

/** 生成满格棋盘并保证有解（颜色、方向都随机） */
export function generateBoard(cfg: RescueConfig, rng: () => number): Board {
  const { rows, cols, colorCount } = cfg;
  const board: Board = [];
  for (let r = 0; r < rows; r++) {
    board[r] = [];
    for (let c = 0; c < cols; c++) {
      board[r][c] = {
        color: Math.floor(rng() * colorCount) % colorCount,
        dir: DIRS[Math.floor(rng() * DIRS.length)],
      };
    }
  }
  // 满格棋盘极端情况下可能无解，重排方向直到有解
  let guard = 0;
  while (!hasValidTaps(board) && guard < 100) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (board[r][c]) {
          board[r][c]!.dir = DIRS[Math.floor(rng() * DIRS.length)];
        }
      }
    }
    guard++;
  }
  return board;
}

/** 全局重排：只改方向、不改颜色，保证有解 */
export function reshuffleDirections(state: RescueState, rng: () => number): void {
  const { rows, cols } = state.cfg;
  const cars: { r: number; c: number }[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (state.board[r][c]) cars.push({ r, c });
    }
  }
  let guard = 0;
  do {
    for (const { r, c } of cars) {
      if (state.board[r][c]) {
        state.board[r][c]!.dir = DIRS[Math.floor(rng() * DIRS.length)];
      }
    }
    guard++;
  } while (!hasValidTaps(state.board) && guard < 200);
}

/** 棋盘补给：随机空格补一辆新车；若补出死局则全局重排 */
export function refillBoard(state: RescueState, rng: () => number): void {
  const { rows, cols, colorCount } = state.cfg;
  const empties: { r: number; c: number }[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (state.board[r][c] === null) empties.push({ r, c });
    }
  }
  if (empties.length === 0) return;
  const cell = empties[Math.floor(rng() * empties.length)];
  state.board[cell.r][cell.c] = {
    color: Math.floor(rng() * colorCount) % colorCount,
    dir: DIRS[Math.floor(rng() * DIRS.length)],
  };
  if (!hasValidTaps(state.board)) {
    reshuffleDirections(state, rng);
  }
}

/** 创建对局：满格棋盘 + 满弹药炮台 + 满血龙 */
export function createRescueState(cfg: RescueConfig, rng: () => number): RescueState {
  const normalized = normalizeRescueConfig(cfg);
  const board = generateBoard(normalized, rng);
  const cannons: Cannon[] = [];
  for (let i = 0; i < normalized.cannonCount; i++) {
    cannons.push({
      color: i % normalized.colorCount,
      ammo: normalized.initialAmmo,
      unlocked: true,
      nextShotAtMs: 0,
    });
  }
  return {
    cfg: normalized,
    board,
    cannons,
    dragon: { hp: normalized.dragonHp, maxHp: normalized.dragonHp },
    tMs: 0,
    status: 'playing',
    moveLog: [],
    shotsFired: 0,
    carsCleared: 0,
  };
}

/** 胜负判定：龙血打空先判胜（同刻先判胜），龙爬到团团判负 */
export function checkRescueStatus(state: RescueState): RescueStatus {
  if (state.dragon.hp <= 0) return 'won';
  if (state.tMs >= state.cfg.reachMs) return 'lost';
  return 'playing';
}

/**
 * 时间推进 + 炮台自动开火（引擎心脏）。
 * 时间用整数毫秒，绝不用浮点秒，保证服务端重放一致。
 */
export function advanceToMs(state: RescueState, tMs: number): RescueState {
  if (state.status !== 'playing') return state;

  const target = Math.min(Math.max(tMs, state.tMs), state.cfg.maxDurationMs);

  for (const cannon of state.cannons) {
    if (!cannon.unlocked) continue;
    if (cannon.nextShotAtMs < state.tMs) cannon.nextShotAtMs = state.tMs;

    // 自动开火：按射速节奏一发一发打，直到时间到 / 没弹药 / 龙死了
    while (cannon.nextShotAtMs <= target && cannon.ammo > 0 && state.dragon.hp > 0) {
      cannon.ammo -= 1;
      state.dragon.hp -= state.cfg.damagePerShot;
      state.shotsFired += 1;
      cannon.nextShotAtMs += state.cfg.shotIntervalMs;
    }

    // 因没弹药中断的，恢复供弹后从当前时刻续上节奏，不「补打」欠发
    if (cannon.ammo === 0 && cannon.nextShotAtMs < target) {
      cannon.nextShotAtMs = target;
    }
  }

  state.tMs = target;
  state.status = checkRescueStatus(state);
  return state;
}

/** 同色且未满的炮台；全满返回 null */
function findSameColorAndNotFull(state: RescueState, color: number): Cannon | null {
  for (const cannon of state.cannons) {
    if (cannon.color === color && cannon.ammo < state.cfg.ammoCap) return cannon;
  }
  return null;
}

/** 任意未满炮台；全满返回 null */
function findAnyNotFull(state: RescueState): Cannon | null {
  for (const cannon of state.cannons) {
    if (cannon.ammo < state.cfg.ammoCap) return cannon;
  }
  return null;
}

/** 点击车辆：先推进时间，再校验/清格/补弹/记录/补给/判定（顺序不能反） */
export function tapCar(
  state: RescueState,
  r: number,
  c: number,
  tMs: number,
  rng: () => number,
): TapResult {
  // 1. 先推进时间（这段时间该开的火必须先开完）
  advanceToMs(state, tMs);
  if (state.status !== 'playing') return { ok: false, reason: 'game_over' };

  // 2. 校验坐标 / 车辆 / 可动性
  const { rows, cols } = state.cfg;
  if (!Number.isInteger(r) || !Number.isInteger(c)) return { ok: false, reason: 'invalid_coord' };
  if (r < 0 || r >= rows || c < 0 || c >= cols) return { ok: false, reason: 'out_of_bounds' };
  const car = state.board[r][c];
  if (!car) return { ok: false, reason: 'empty' };
  if (!canMove(state.board, r, c)) return { ok: false, reason: 'blocked' };

  // 3. 清空该格
  state.board[r][c] = null;
  state.carsCleared += 1;

  // 4. 补弹（同色优先，全满溢出丢弃）
  const target = findSameColorAndNotFull(state, car.color) ?? findAnyNotFull(state);
  if (target) {
    target.ammo = Math.min(target.ammo + state.cfg.ammoPerCar, state.cfg.ammoCap);
  }

  // 5. 记录 moveLog
  state.moveLog.push({ type: 'tap', r, c, t: tMs });

  // 6. 棋盘补给（同一 rng，保证重放一致）
  refillBoard(state, rng);

  // 7. 判定状态
  state.status = checkRescueStatus(state);

  return { ok: true };
}

/** 服务端重放：事件带时间戳，服务端自己推进到终局，绝不采信客户端胜负 */
export function replayRescue(
  seed: number,
  cfg: RescueConfig,
  actions: TapAction[],
  opts: ReplayOptions = {},
): ReplayResult {
  const minGap = opts.minTapGapMs ?? 120;
  const rng = createRng(seed);
  const state = createRescueState(cfg, rng);

  let lastT = -Infinity;
  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    const t = Number(a.t);

    if (!Number.isFinite(t) || t < 0) return { state, error: `invalid_time_at_${i}` };
    if (t <= lastT) return { state, error: `time_not_increasing_at_${i}` };
    if (lastT !== -Infinity && t - lastT < minGap) return { state, error: `tap_too_fast_at_${i}` };
    if (t > cfg.maxDurationMs) return { state, error: `time_exceeds_limit_at_${i}` };

    lastT = t;
    const res = tapCar(state, Number(a.r), Number(a.c), t, rng);
    if (!res.ok) return { state, error: `invalid_tap_at_${i}:${res.reason}` };
  }

  // 玩家停手后，服务端自己把时间推到终局
  while (state.status === 'playing' && state.tMs < cfg.maxDurationMs) {
    advanceToMs(state, Math.min(state.tMs + 100, cfg.maxDurationMs));
  }

  return { state };
}

/** 调试用字符渲染棋盘 */
export function renderBoard(board: Board): string {
  const arrows: Record<Direction, string> = { up: '↑', down: '↓', left: '←', right: '→' };
  return board
    .map((row) => row.map((cell) => (cell ? arrows[cell.dir] : '·')).join(''))
    .join('\n');
}

/** 调试用战况描述 */
export function describeState(state: RescueState): string {
  return [
    `t=${state.tMs}ms status=${state.status}`,
    `dragon=${state.dragon.hp}/${state.dragon.maxHp} shots=${state.shotsFired} cars=${state.carsCleared}`,
    `cannons=[${state.cannons.map((c) => `c${c.color}:${c.ammo}`).join(',')}]`,
  ].join(' ');
}

/** 五关实测参数（balance-sim.mjs 标定，见规格书 5.2） */
export const DEFAULT_RESCUE_LEVELS: RescueConfig[] = [
  {
    level: 1,
    rows: 7,
    cols: 6,
    colorCount: 4,
    dragonHp: 155,
    reachMs: 45000,
    cannonCount: 4,
    shotIntervalMs: 600,
    damagePerShot: 1,
    ammoPerCar: 5,
    ammoCap: 22,
    initialAmmo: 8,
    maxDurationMs: 150000,
  },
  {
    level: 2,
    rows: 7,
    cols: 6,
    colorCount: 4,
    dragonHp: 257,
    reachMs: 42000,
    cannonCount: 4,
    shotIntervalMs: 550,
    damagePerShot: 1,
    ammoPerCar: 4,
    ammoCap: 22,
    initialAmmo: 8,
    maxDurationMs: 150000,
  },
  {
    level: 3,
    rows: 7,
    cols: 6,
    colorCount: 4,
    dragonHp: 261,
    reachMs: 40000,
    cannonCount: 4,
    shotIntervalMs: 500,
    damagePerShot: 1,
    ammoPerCar: 4,
    ammoCap: 22,
    initialAmmo: 8,
    maxDurationMs: 150000,
  },
  {
    level: 4,
    rows: 7,
    cols: 7,
    colorCount: 5,
    dragonHp: 272,
    reachMs: 38000,
    cannonCount: 5,
    shotIntervalMs: 480,
    damagePerShot: 1,
    ammoPerCar: 4,
    ammoCap: 22,
    initialAmmo: 8,
    maxDurationMs: 150000,
  },
  {
    level: 5,
    rows: 7,
    cols: 7,
    colorCount: 5,
    dragonHp: 266,
    reachMs: 36000,
    cannonCount: 5,
    shotIntervalMs: 450,
    damagePerShot: 1,
    ammoPerCar: 4,
    ammoCap: 22,
    initialAmmo: 8,
    maxDurationMs: 150000,
  },
];
