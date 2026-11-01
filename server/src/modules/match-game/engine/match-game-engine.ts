/**
 * 消消乐（三消）确定性引擎 v1.0
 *
 * 设计约束（来自开发规格书第 9 / 12 章）：
 * 1. 纯函数 + 确定性随机：同一 seed + 同一操作序列，客户端与服务端必须得到逐格一致的结果，
 *    因此引擎内不得出现 Date.now() / Math.random() / 任何平台 API。
 * 2. 服务端反作弊依赖「重放」：客户端只上报 { seed, moves }，服务端用本引擎重放得到真实结果。
 * 3. 前后端共用同一份实现（方案：同一份源码 copy 两份，见文件尾部 SYNC 说明）。
 *
 * 棋盘用 number[][] 表示，数字 = 颜色 / 角色索引（0..colorCount-1），-1 仅作为消除中间态。
 */

export const ENGINE_VERSION = '1.0';

export type Move = { r1: number; c1: number; r2: number; c2: number };
export type GameAction = Move | { type: 'shuffle' };

export type Target = { color: number; need: number; got: number };

export type GameStatus = 'playing' | 'won' | 'lost';

export interface GameState {
  rows: number;
  cols: number;
  colorCount: number;
  moveLimit: number;
  movesLeft: number;
  score: number;
  targets: Target[];
  board: number[][];
  status: GameStatus;
  shuffleCount: number;
}

export interface EngineConfig {
  rows: number;
  cols: number;
  colorCount: number;
  moveLimit: number;
  /** 目标定义：每种颜色需要消除的数量（不传则默认取 colorCount 的前 2 种颜色各 25 个） */
  targetSpec?: { color: number; need: number }[];
}

/**
 * 一次连锁（cascade）的中间帧，仅用于前端播放「消除 → 上方下落补位」动画。
 * 不参与 rng，不影响棋盘结果与服务端重放校验。
 */
export interface CascadeFrame {
  /** 刚消除完的棋盘：被消除的格子为 -1 */
  clearedBoard: number[][];
  /** 上方图标下落 + 顶部补位之后的棋盘 */
  board: number[][];
  /** 补位后 idx → 从上方掉落的行数（大于 0 才需要播放下落动画） */
  drops: Record<number, number>;
  /** 本帧被消除的格子索引 */
  cleared: number[];
  /** 第几段连锁（从 1 开始） */
  combo: number;
}

export type MoveResult =
  | { ok: true; state: GameState; cleared: number; combo: number; frames: CascadeFrame[] }
  | { ok: false; reason: 'not_adjacent' | 'out_of_range' | 'no_match' | 'finished' };

/* ------------------------------------------------------------------ */
/* 确定性随机：mulberry32（同 seed 同序列，跨端一致）                    */
/* ------------------------------------------------------------------ */

export function createRng(seed: number): () => number {
  // seed 取模到 32 位无符号，避免 bigint 精度问题
  let a = Math.abs(Math.floor(seed)) % 4294967296;
  return function next(): number {
    a = (a + 0x6d2b79f5) % 4294967296;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, max: number): number {
  return Math.min(max - 1, Math.floor(rng() * max));
}

/* ------------------------------------------------------------------ */
/* 棋盘生成                                                            */
/* ------------------------------------------------------------------ */

function makeEmpty(rows: number, cols: number): number[][] {
  const board: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: number[] = [];
    for (let c = 0; c < cols; c++) row.push(0);
    board.push(row);
  }
  return board;
}

/** 生成一个「无初始三连」的棋盘 */
function fillNoMatch(board: number[][], rows: number, cols: number, colorCount: number, rng: () => number): void {
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const banned: number[] = [];
      if (c >= 2 && board[r][c - 1] === board[r][c - 2]) banned.push(board[r][c - 1]);
      if (r >= 2 && board[r - 1][c] === board[r - 2][c]) banned.push(board[r - 1][c]);
      let color = randInt(rng, colorCount);
      let guard = 0;
      while (banned.includes(color) && guard++ < 32) color = randInt(rng, colorCount);
      board[r][c] = color;
    }
  }
}

/** 找出所有三连及以上的格子坐标 */
export function findMatches(board: number[][], rows: number, cols: number): Set<number> {
  const hit = new Set<number>();
  // 横向
  for (let r = 0; r < rows; r++) {
    let runStart = 0;
    for (let c = 1; c <= cols; c++) {
      const same = c < cols && board[r][c] !== -1 && board[r][c] === board[r][runStart];
      if (!same) {
        const len = c - runStart;
        if (len >= 3 && board[r][runStart] !== -1) {
          for (let k = runStart; k < c; k++) hit.add(r * cols + k);
        }
        runStart = c;
      }
    }
  }
  // 纵向
  for (let c = 0; c < cols; c++) {
    let runStart = 0;
    for (let r = 1; r <= rows; r++) {
      const same = r < rows && board[r][c] !== -1 && board[r][c] === board[runStart][c];
      if (!same) {
        const len = r - runStart;
        if (len >= 3 && board[runStart][c] !== -1) {
          for (let k = runStart; k < r; k++) hit.add(k * cols + c);
        }
        runStart = r;
      }
    }
  }
  return hit;
}

function swapCells(board: number[][], r1: number, c1: number, r2: number, c2: number): void {
  const tmp = board[r1][c1];
  board[r1][c1] = board[r2][c2];
  board[r2][c2] = tmp;
}

/** 是否为合法的一步（会产生消除） */
export function isMatchMove(board: number[][], rows: number, cols: number, m: Move): boolean {
  if (Math.abs(m.r1 - m.r2) + Math.abs(m.c1 - m.c2) !== 1) return false;
  swapCells(board, m.r1, m.c1, m.r2, m.c2);
  const ok = findMatches(board, rows, cols).size > 0;
  swapCells(board, m.r1, m.c1, m.r2, m.c2);
  return ok;
}

/** 是否还有可行步（死局检测） */
export function hasValidMove(board: number[][], rows: number, cols: number): boolean {
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (c + 1 < cols && isMatchMove(board, rows, cols, { r1: r, c1: c, r2: r, c2: c + 1 })) return true;
      if (r + 1 < rows && isMatchMove(board, rows, cols, { r1: r, c1: c, r2: r + 1, c2: c })) return true;
    }
  }
  return false;
}

/** 颜色多重集（重排后必须保持不变） */
export function colorMultiset(board: number[][], rows: number, cols: number): Record<number, number> {
  const map: Record<number, number> = {};
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = board[r][c];
      if (v < 0) continue;
      map[v] = (map[v] || 0) + 1;
    }
  }
  return map;
}

/**
 * 按「颜色计数」重排出一盘无三连的棋盘（逐格填色 + 冲突回退）。
 * 与「随机洗牌后反复校验」相比，49 格下随机洗牌几乎不可能无三连（概率 1e-4 量级），
 * 所以这里改成带约束的构造式重排：既保证多重集完全不变，又能稳定成功。
 */
function buildFromCounts(
  counts: Record<number, number>,
  rows: number,
  cols: number,
  rng: () => number,
): number[][] | null {
  for (let attempt = 0; attempt < 80; attempt++) {
    const remain: Record<number, number> = { ...counts };
    const colors = Object.keys(remain).map(Number);
    const next = makeEmpty(rows, cols);
    let ok = true;
    for (let r = 0; r < rows && ok; r++) {
      for (let c = 0; c < cols && ok; c++) {
        const banned: number[] = [];
        if (c >= 2 && next[r][c - 1] === next[r][c - 2]) banned.push(next[r][c - 1]);
        if (r >= 2 && next[r - 1][c] === next[r - 2][c]) banned.push(next[r - 1][c]);
        const avail = colors.filter(k => (remain[k] || 0) > 0 && !banned.includes(k));
        if (!avail.length) {
          ok = false;
          break;
        }
        // 按剩余数量加权随机，盘面更自然
        const total = avail.reduce((s, k) => s + remain[k], 0);
        let point = rng() * total;
        let picked = avail[avail.length - 1];
        for (const k of avail) {
          point -= remain[k];
          if (point <= 0) {
            picked = k;
            break;
          }
        }
        next[r][c] = picked;
        remain[picked] -= 1;
      }
    }
    if (ok) return next;
  }
  return null;
}

/**
 * 死局重排：多重集不变、无三连、有可行步。
 * 成功返回 true；极端失败返回 false（调用方兜底重新生成）。
 */
export function shuffleBoard(board: number[][], rows: number, cols: number, _colorCount: number, rng: () => number): boolean {
  const counts = colorMultiset(board, rows, cols);
  for (let attempt = 0; attempt < 8; attempt++) {
    const next = buildFromCounts(counts, rows, cols, rng);
    if (next && findMatches(next, rows, cols).size === 0 && hasValidMove(next, rows, cols)) {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) board[r][c] = next[r][c];
      return true;
    }
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* 对外主流程                                                          */
/* ------------------------------------------------------------------ */

export const DEFAULT_CONFIG: EngineConfig = { rows: 7, cols: 7, colorCount: 4, moveLimit: 22 };

/** 由种子创建一局完整初始状态（客户端开局 / 服务端重放都用它） */
export function createGame(seed: number, config: Partial<EngineConfig> = {}): GameState {
  const cfg: EngineConfig = { ...DEFAULT_CONFIG, ...config };
  const rows = Math.max(4, Math.min(10, cfg.rows));
  const cols = Math.max(4, Math.min(10, cfg.cols));
  const colorCount = Math.max(3, Math.min(6, cfg.colorCount));
  const rng = createRng(seed);

  let board = makeEmpty(rows, cols);
  let guard = 0;
  do {
    fillNoMatch(board, rows, cols, colorCount, rng);
    guard++;
  } while ((findMatches(board, rows, cols).size > 0 || !hasValidMove(board, rows, cols)) && guard < 40);
  if (!hasValidMove(board, rows, cols)) board = makeEmpty(rows, cols); // 理论不可达，兜底

  const targetSpec =
    cfg.targetSpec && cfg.targetSpec.length
      ? cfg.targetSpec
      : [
          { color: 0, need: 24 },
          { color: Math.min(1, colorCount - 1), need: 24 },
        ];

  return {
    rows,
    cols,
    colorCount,
    moveLimit: cfg.moveLimit,
    movesLeft: cfg.moveLimit,
    score: 0,
    targets: targetSpec.map(t => ({ color: t.color, need: t.need, got: 0 })),
    board,
    status: 'playing',
    shuffleCount: 0,
  };
}

function cloneState(s: GameState): GameState {
  return {
    ...s,
    board: s.board.map(row => row.slice()),
    targets: s.targets.map(t => ({ ...t })),
  };
}

function allTargetsDone(s: GameState): boolean {
  return s.targets.every(t => t.got >= t.need);
}

/**
 * 本列已有图标整体下移补空位，顶部再补新图标。
 * 返回每个格子从上方掉落的行数，供前端播放下落动画（0/缺省表示原地不动）。
 */
function dropAndRefill(
  board: number[][],
  rows: number,
  cols: number,
  colorCount: number,
  rng: () => number,
): Record<number, number> {
  const drops: Record<number, number> = {};
  for (let c = 0; c < cols; c++) {
    // 从底往上收集「没有被消除」的图标，同时记住它原来的行号
    const kept: { color: number; row: number }[] = [];
    for (let r = rows - 1; r >= 0; r--) {
      if (board[r][c] !== -1) kept.push({ color: board[r][c], row: r });
    }
    for (let r = rows - 1, i = 0; r >= 0; r--, i++) {
      if (i < kept.length) {
        board[r][c] = kept[i].color;
        // 原行号在上方 → 需要向下移动 (r - row) 行
        const moved = r - kept[i].row;
        if (moved > 0) drops[r * cols + c] = moved;
        continue;
      }
      // 空位由「生成器」从棋盘顶部之外补入，下落距离走出棋盘
      // 补位时尽量避免「补出来就三连」，保持连锁是惊喜而非必然（同 seed 结果一致，可重放）
      let color = randInt(rng, colorCount);
      for (let guard = 0; guard < 8; guard++) {
        const tripleLeft = c >= 2 && board[r][c - 1] === color && board[r][c - 2] === color;
        const tripleBelow = r + 2 < rows && board[r + 1][c] === color && board[r + 2][c] === color;
        if (!tripleLeft && !tripleBelow) break;
        color = randInt(rng, colorCount);
      }
      board[r][c] = color;
      drops[r * cols + c] = r + 1;
    }
  }
  return drops;
}

/**
 * 执行一步交换。state 不会被修改（内部 clone），返回新状态。
 * 非法步（不相邻 / 不产生消除）返回 ok:false，调用方不计步数。
 */
export function applyMove(state: GameState, move: Move, rng: () => number): MoveResult {
  if (state.status !== 'playing') return { ok: false, reason: 'finished' };
  const { rows, cols } = state;
  const inRange = (r: number, c: number) => r >= 0 && r < rows && c >= 0 && c < cols;
  if (!inRange(move.r1, move.c1) || !inRange(move.r2, move.c2)) return { ok: false, reason: 'out_of_range' };
  if (Math.abs(move.r1 - move.r2) + Math.abs(move.c1 - move.c2) !== 1) return { ok: false, reason: 'not_adjacent' };

  const next = cloneState(state);
  swapCells(next.board, move.r1, move.c1, move.r2, move.c2);
  if (findMatches(next.board, rows, cols).size === 0) {
    swapCells(next.board, move.r1, move.c1, move.r2, move.c2);
    return { ok: false, reason: 'no_match' };
  }

  next.movesLeft -= 1;
  let combo = 0;
  let cleared = 0;
  const frames: CascadeFrame[] = [];
  for (let cascade = 1; cascade <= 50; cascade++) {
    const matches = findMatches(next.board, rows, cols);
    if (matches.size === 0) break;
    combo = cascade;
    cleared += matches.size;
    next.score += matches.size * 10 * cascade;
    const clearedIdx: number[] = [];
    matches.forEach(idx => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const color = next.board[r][c];
      const target = next.targets.find(t => t.color === color);
      if (target) target.got += 1;
      next.board[r][c] = -1;
      clearedIdx.push(idx);
    });
    const clearedBoard = next.board.map(row => [...row]);
    const drops = dropAndRefill(next.board, rows, cols, next.colorCount, rng);
    frames.push({
      clearedBoard,
      board: next.board.map(row => [...row]),
      drops,
      cleared: clearedIdx,
      combo: cascade,
    });
  }

  if (allTargetsDone(next)) {
    next.status = 'won';
  } else if (next.movesLeft <= 0) {
    next.status = 'lost';
  } else if (!hasValidMove(next.board, rows, cols)) {
    if (!shuffleBoard(next.board, rows, cols, next.colorCount, rng)) {
      // 兜底：重排彻底失败时重建棋盘，避免玩家卡死
      fillNoMatch(next.board, rows, cols, next.colorCount, rng);
    }
    next.shuffleCount += 1;
  }

  return { ok: true, state: next, cleared, combo, frames };
}

/**
 * 游戏内运行器：内部持有 rng，保证与开局同一条随机序列。
 * 客户端用它做交互，服务端重放也可以直接用它。
 */
export class MatchGame {
  readonly seed: number;
  state: GameState;
  private rng: () => number;

  constructor(seed: number, config: Partial<EngineConfig> = {}) {
    this.seed = seed;
    this.state = createGame(seed, config);
    this.rng = createRng(seed);
  }

  move(m: Move): MoveResult {
    const res = applyMove(this.state, m, this.rng);
    if (res.ok) this.state = res.state;
    return res;
  }

  /** 炸弹道具：保持棋子颜色数量不变，按确定性 RNG 重新排列棋盘。 */
  shuffle(): boolean {
    if (this.state.status !== 'playing') return false;
    const next = cloneState(this.state);
    if (!shuffleBoard(next.board, next.rows, next.cols, next.colorCount, this.rng)) return false;
    next.shuffleCount += 1;
    this.state = next;
    return true;
  }
}

export interface ReplayResult {
  ok: boolean;
  error?: string;
  state: GameState;
  engineVersion: string;
}

/**
 * 服务端重放：同一 seed + 同一操作序列 → 得到真实结果。
 * 任何一步非法 / 步数超限 → ok:false（调用方拒绝发奖）。
 */
export function replay(
  seed: number,
  moves: GameAction[],
  config: Partial<EngineConfig> = {},
  allowShuffle = false,
): ReplayResult {
  const game = new MatchGame(seed, config);
  let shuffleCount = 0;
  if (moves.length > game.state.moveLimit + (allowShuffle ? 1 : 0)) {
    return { ok: false, error: 'too_many_moves', state: game.state, engineVersion: ENGINE_VERSION };
  }
  for (let i = 0; i < moves.length; i++) {
    const action = moves[i];
    if ('type' in action && action.type === 'shuffle') {
      shuffleCount += 1;
      if (!allowShuffle || shuffleCount > 1 || !game.shuffle()) {
        return { ok: false, error: `illegal_shuffle_${i + 1}`, state: game.state, engineVersion: ENGINE_VERSION };
      }
      continue;
    }
    const m = action as Move;
    const res = game.move({ r1: m.r1, c1: m.c1, r2: m.r2, c2: m.c2 });
    if (!res.ok) {
      return { ok: false, error: `illegal_move_${i + 1}`, state: game.state, engineVersion: ENGINE_VERSION };
    }
    if (game.state.status !== 'playing') break;
  }
  return { ok: true, state: game.state, engineVersion: ENGINE_VERSION };
}

/* ------------------------------------------------------------------
 * SYNC 说明：服务端副本位于
 *   server/src/modules/match-game/engine/match-game-engine.ts
 * 本文件是唯一源码，修改后执行：
 *   cp src/lib/match-game/engine.ts server/src/modules/match-game/engine/match-game-engine.ts
 * 一致性校验脚本：server/scripts/match-game-engine.spec.mjs
 * ------------------------------------------------------------------ */
