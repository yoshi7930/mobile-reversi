(() => {
  'use strict';

  // ===== 定数 =====
  const EMPTY = 0;
  const BLACK = 1;
  const WHITE = -1;
  const BOARD_SIZE = 8;
  const DIRECTIONS = [
    [-1, -1], [-1, 0], [-1, 1],
    [0, -1],           [0, 1],
    [1, -1],  [1, 0],  [1, 1]
  ];

  // 盤面の位置評価テーブル（角を高評価、X打ち・C打ちを低評価）
  const POSITION_WEIGHTS = [
    120, -25,  20,   5,   5,  20, -25, 120,
    -25, -45,  -5,  -5,  -5,  -5, -45, -25,
     20,  -5,  15,   3,   3,  15,  -5,  20,
      5,  -5,   3,   3,   3,   3,  -5,   5,
      5,  -5,   3,   3,   3,   3,  -5,   5,
     20,  -5,  15,   3,   3,  15,  -5,  20,
    -25, -45,  -5,  -5,  -5,  -5, -45, -25,
    120, -25,  20,   5,   5,  20, -25, 120
  ];

  // ===== ゲーム状態 =====
  const state = {
    board: new Int8Array(64),
    currentPlayer: BLACK,
    mode: 'cpu',         // 'cpu' | 'pvp'
    humanColor: BLACK,   // CPU対戦時のプレイヤー色
    cpuLevel: 25,        // 1〜100
    pvpNames: {
      black: 'プレイヤー1',
      white: 'プレイヤー2'
    },
    isGameOver: false,
    isCpuThinking: false,
    hasStartedOnce: false,
    showHints: true,
    soundEnabled: true,
    viewMode: '3d',      // '3d' | '2d'
    lastMoveIndex: -1,
    history: [],         // 待った用履歴
    cpuTimerId: null,
    toastTimerId: null
  };

  // ===== DOM要素 =====
  const el = {
    splashScreen: document.getElementById('splash-screen'),
    boardFrame: document.getElementById('board-frame'),
    board: document.getElementById('board'),
    board3dWrap: document.getElementById('board-3d-wrap'),
    board3dCanvas: document.getElementById('board-3d-canvas'),
    board3dLoading: document.getElementById('board-3d-loading'),
    btnViewMode: document.getElementById('btn-view-mode'),
    viewModeLabel: document.getElementById('view-mode-label'),
    btnCamAngle: document.getElementById('btn-cam-angle'),
    btnCamReset: document.getElementById('btn-cam-reset'),
    toast: document.getElementById('toast'),
    playerBlack: document.getElementById('player-black'),
    playerWhite: document.getElementById('player-white'),
    labelBlack: document.getElementById('label-black'),
    labelWhite: document.getElementById('label-white'),
    countBlack: document.getElementById('count-black'),
    countWhite: document.getElementById('count-white'),
    modeBadge: document.getElementById('mode-badge'),
    turnText: document.getElementById('turn-text'),

    btnSound: document.getElementById('btn-sound'),
    soundIcon: document.getElementById('sound-icon'),
    btnHint: document.getElementById('btn-hint'),
    btnMenu: document.getElementById('btn-menu'),
    btnUndo: document.getElementById('btn-undo'),
    btnRestart: document.getElementById('btn-restart'),
    btnNewGame: document.getElementById('btn-new-game'),

    titleScreen: document.getElementById('title-screen'),
    cpuSetupScreen: document.getElementById('cpu-setup-screen'),
    pvpSetupScreen: document.getElementById('pvp-setup-screen'),
    btnSelectCpu: document.getElementById('btn-select-cpu'),
    btnSelectPvp: document.getElementById('btn-select-pvp'),
    btnBackToTitle: document.getElementById('btn-back-to-title'),
    btnBackFromPvp: document.getElementById('btn-back-from-pvp'),
    pvpNameBlack: document.getElementById('pvp-name-black'),
    pvpNameWhite: document.getElementById('pvp-name-white'),
    btnSwapNames: document.getElementById('btn-swap-names'),
    btnStartPvpGame: document.getElementById('btn-start-pvp-game'),
    cpuLevelSlider: document.getElementById('cpu-level-slider'),
    cpuLevelInput: document.getElementById('cpu-level-input'),
    cpuLevelDesc: document.getElementById('cpu-level-desc'),
    presetBtns: document.querySelectorAll('.preset-btn'),
    colorBlackBtn: document.getElementById('color-black'),
    colorWhiteBtn: document.getElementById('color-white'),
    btnResumeGame: document.getElementById('btn-resume-game'),
    btnStartCpuGame: document.getElementById('btn-start-cpu-game'),

    resultModal: document.getElementById('result-modal'),
    resultTrophy: document.getElementById('result-trophy'),
    resultSubtitle: document.getElementById('result-subtitle'),
    resultLabelBlack: document.getElementById('result-label-black'),
    resultLabelWhite: document.getElementById('result-label-white'),
    resultCountBlack: document.getElementById('result-count-black'),
    resultCountWhite: document.getElementById('result-count-white'),
    resultBarBlack: document.getElementById('result-bar-black'),
    resultBarWhite: document.getElementById('result-bar-white'),
    btnResultMenu: document.getElementById('btn-result-menu'),
    btnResultRematch: document.getElementById('btn-result-rematch')
  };

  // 設定モーダルの一時編集値
  const draftSettings = {
    mode: 'cpu',
    cpuLevel: 25,
    humanColor: BLACK
  };

  // ===== 効果音（Web Audio API：リアルな石の音合成） =====
  let audioCtx = null;
  let noiseBuffer = null;

  function ensureAudioContext() {
    if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AudioContextClass();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    if (audioCtx && !noiseBuffer) {
      // 短い衝撃音用のホワイトノイズバッファを事前生成
      const sampleRate = audioCtx.sampleRate;
      const length = Math.floor(sampleRate * 0.08);
      noiseBuffer = audioCtx.createBuffer(1, length, sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
  }

  /**
   * プラスチックのリバーシ石を盤面に「パチッ／コツッ」と置くリアルな音を合成
   */
  function playDiscImpact(startTime, intensity = 1.0, pitchScale = 1.0) {
    if (!audioCtx || !noiseBuffer) return;

    // 1) 硬質なアタック音（バンドパスフィルタを通した短いノイズ衝撃）
    const noiseSrc = audioCtx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;

    const bandpass = audioCtx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.setValueAtTime(2750 * pitchScale, startTime);
    bandpass.Q.setValueAtTime(2.4, startTime);

    const highShelf = audioCtx.createBiquadFilter();
    highShelf.type = 'highshelf';
    highShelf.frequency.setValueAtTime(4200, startTime);
    highShelf.gain.setValueAtTime(4, startTime);

    const noiseGain = audioCtx.createGain();
    noiseGain.gain.setValueAtTime(0.001, startTime);
    noiseGain.gain.linearRampToValueAtTime(0.55 * intensity, startTime + 0.002);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.022);

    noiseSrc.connect(bandpass);
    bandpass.connect(highShelf);
    highShelf.connect(noiseGain);
    noiseGain.connect(audioCtx.destination);
    noiseSrc.start(startTime);
    noiseSrc.stop(startTime + 0.028);

    // 2) 石本体の「コツッ」という共鳴音（急速ピッチダウン）
    const bodyOsc = audioCtx.createOscillator();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(560 * pitchScale, startTime);
    bodyOsc.frequency.exponentialRampToValueAtTime(175 * pitchScale, startTime + 0.028);

    const bodyGain = audioCtx.createGain();
    bodyGain.gain.setValueAtTime(0.28 * intensity, startTime);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.036);

    bodyOsc.connect(bodyGain);
    bodyGain.connect(audioCtx.destination);
    bodyOsc.start(startTime);
    bodyOsc.stop(startTime + 0.04);

    // 3) 盤面に響く軽い低域の余韻
    const boardOsc = audioCtx.createOscillator();
    boardOsc.type = 'sine';
    boardOsc.frequency.setValueAtTime(165 * pitchScale, startTime);
    boardOsc.frequency.exponentialRampToValueAtTime(78, startTime + 0.045);

    const boardGain = audioCtx.createGain();
    boardGain.gain.setValueAtTime(0.18 * intensity, startTime);
    boardGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.055);

    boardOsc.connect(boardGain);
    boardGain.connect(audioCtx.destination);
    boardOsc.start(startTime);
    boardOsc.stop(startTime + 0.06);
  }

  /**
   * 石が裏返る際の軽い「パタッ」という音
   */
  function playDiscFlipSound(startTime, index) {
    if (!audioCtx || !noiseBuffer) return;
    const pitchJitter = 0.94 + Math.random() * 0.16 + Math.min(index, 6) * 0.03;

    const noiseSrc = audioCtx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(3400 * pitchJitter, startTime);
    filter.Q.setValueAtTime(3.0, startTime);

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(0.24, startTime + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.016);

    noiseSrc.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    noiseSrc.start(startTime);
    noiseSrc.stop(startTime + 0.02);

    const clickOsc = audioCtx.createOscillator();
    clickOsc.type = 'sine';
    clickOsc.frequency.setValueAtTime(420 * pitchJitter, startTime);
    clickOsc.frequency.exponentialRampToValueAtTime(210 * pitchJitter, startTime + 0.016);

    const clickGain = audioCtx.createGain();
    clickGain.gain.setValueAtTime(0.11, startTime);
    clickGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.02);

    clickOsc.connect(clickGain);
    clickGain.connect(audioCtx.destination);
    clickOsc.start(startTime);
    clickOsc.stop(startTime + 0.024);
  }

  function playTone(freq, duration, type = 'sine', volume = 0.12) {
    if (!state.soundEnabled) return;
    try {
      ensureAudioContext();
      if (!audioCtx) return;
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(volume, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + duration);
    } catch {
      // 音声再生不可環境では無視
    }
  }

  function playPlaceSound(flipCount) {
    if (!state.soundEnabled) return;
    try {
      ensureAudioContext();
      if (!audioCtx) return;
      const now = audioCtx.currentTime;
      const pitchJitter = 0.96 + Math.random() * 0.08;

      // 1) 石を盤面に置くメインの音
      playDiscImpact(now, 1.0, pitchJitter);

      // 2) 裏返る石の数に合わせて「パタパタッ」と連鎖音を再生
      const flipsToPlay = Math.min(flipCount, 7);
      for (let i = 0; i < flipsToPlay; i++) {
        const flipTime = now + 0.095 + i * 0.042;
        playDiscFlipSound(flipTime, i);
      }
    } catch {
      // 音声再生不可環境では無視
    }
  }

  function playPassSound() {
    playTone(240, 0.14, 'sine', 0.09);
  }

  function playFinishSound(isWin) {
    if (!state.soundEnabled) return;
    const notes = isWin ? [523, 659, 784, 1046] : [392, 349, 330];
    notes.forEach((n, idx) => {
      setTimeout(() => playTone(n, 0.2, 'triangle', 0.11), idx * 105);
    });
  }

  // ===== リバーシ盤面ロジック =====
  function createInitialBoard() {
    const b = new Int8Array(64);
    b[27] = WHITE;
    b[28] = BLACK;
    b[35] = BLACK;
    b[36] = WHITE;
    return b;
  }

  function getFlips(board, index, player) {
    if (board[index] !== EMPTY) return [];
    const r0 = Math.floor(index / BOARD_SIZE);
    const c0 = index % BOARD_SIZE;
    const opponent = -player;
    const flips = [];

    for (let d = 0; d < DIRECTIONS.length; d++) {
      const dr = DIRECTIONS[d][0];
      const dc = DIRECTIONS[d][1];
      let r = r0 + dr;
      let c = c0 + dc;
      const line = [];

      while (r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE) {
        const idx = r * BOARD_SIZE + c;
        const cell = board[idx];
        if (cell === opponent) {
          line.push(idx);
        } else if (cell === player) {
          if (line.length > 0) {
            for (let i = 0; i < line.length; i++) flips.push(line[i]);
          }
          break;
        } else {
          break;
        }
        r += dr;
        c += dc;
      }
    }
    return flips;
  }

  function getValidMoves(board, player) {
    const moves = [];
    for (let i = 0; i < 64; i++) {
      if (board[i] === EMPTY) {
        const flips = getFlips(board, i, player);
        if (flips.length > 0) {
          moves.push({ index: i, flips });
        }
      }
    }
    return moves;
  }

  function applyMoveToBoard(board, index, flips, player) {
    const next = new Int8Array(board);
    next[index] = player;
    for (let i = 0; i < flips.length; i++) {
      next[flips[i]] = player;
    }
    return next;
  }

  function countDiscs(board) {
    let black = 0;
    let white = 0;
    for (let i = 0; i < 64; i++) {
      if (board[i] === BLACK) black++;
      else if (board[i] === WHITE) white++;
    }
    return { black, white, empty: 64 - black - white };
  }

  // ===== CPU AI（常にランダム要素あり・レベル1〜100） =====
  function evaluateBoard(board, aiPlayer) {
    const counts = countDiscs(board);
    const opponent = -aiPlayer;
    const aiDiscs = aiPlayer === BLACK ? counts.black : counts.white;
    const oppDiscs = aiPlayer === BLACK ? counts.white : counts.black;

    // 終局判定
    if (counts.empty === 0) {
      return (aiDiscs - oppDiscs) * 1000;
    }

    // 位置スコア
    let posScore = 0;
    for (let i = 0; i < 64; i++) {
      if (board[i] === aiPlayer) posScore += POSITION_WEIGHTS[i];
      else if (board[i] === opponent) posScore -= POSITION_WEIGHTS[i];
    }

    // 着手可能数（モビリティ）
    const aiMobility = getValidMoves(board, aiPlayer).length;
    const oppMobility = getValidMoves(board, opponent).length;
    if (aiMobility === 0 && oppMobility === 0) {
      return (aiDiscs - oppDiscs) * 1000;
    }
    const mobilityScore = (aiMobility - oppMobility) * 14;

    // 終盤ほど石数の重みを増やす
    const discWeight = counts.empty <= 14 ? 12 : (counts.empty <= 28 ? 3 : 0.5);
    const discScore = (aiDiscs - oppDiscs) * discWeight;

    return posScore + mobilityScore + discScore;
  }

  function alphabeta(board, depth, alpha, beta, currentPlayer, aiPlayer) {
    const moves = getValidMoves(board, currentPlayer);
    if (depth === 0) {
      return evaluateBoard(board, aiPlayer);
    }

    if (moves.length === 0) {
      const oppMoves = getValidMoves(board, -currentPlayer);
      if (oppMoves.length === 0) {
        return evaluateBoard(board, aiPlayer);
      }
      return alphabeta(board, depth - 1, alpha, beta, -currentPlayer, aiPlayer);
    }

    const isMaximizing = currentPlayer === aiPlayer;
    if (isMaximizing) {
      let best = -Infinity;
      for (let i = 0; i < moves.length; i++) {
        const nextBoard = applyMoveToBoard(board, moves[i].index, moves[i].flips, currentPlayer);
        const score = alphabeta(nextBoard, depth - 1, alpha, beta, -currentPlayer, aiPlayer);
        if (score > best) best = score;
        if (best > alpha) alpha = best;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = Infinity;
      for (let i = 0; i < moves.length; i++) {
        const nextBoard = applyMoveToBoard(board, moves[i].index, moves[i].flips, currentPlayer);
        const score = alphabeta(nextBoard, depth - 1, alpha, beta, -currentPlayer, aiPlayer);
        if (score < best) best = score;
        if (best < beta) beta = best;
        if (beta <= alpha) break;
      }
      return best;
    }
  }

  /**
   * レベル1〜100のCPUの手を選択する。
   * 全レベルでランダム性（確率的選択）を持ち、レベルが上がるほど評価の高い手を選びやすくなる。
   */
  function chooseCpuMove(board, aiPlayer, level) {
    const moves = getValidMoves(board, aiPlayer);
    if (moves.length === 0) return null;
    if (moves.length === 1) return moves[0];

    // Lv.1 は完全ランダム
    if (level <= 1) {
      return moves[Math.floor(Math.random() * moves.length)];
    }

    // レベルを 0.0〜1.0 に正規化
    const norm = (level - 1) / 99;

    // 低〜中レベルでは確率的に完全ランダム手を混ぜる（Lv.2で92% → Lv.100で3%の揺らぎ）
    const pureRandomProb = Math.max(0.03, Math.pow(1 - norm, 1.55) * 0.95);
    if (Math.random() < pureRandomProb) {
      return moves[Math.floor(Math.random() * moves.length)];
    }

    // レベルに応じた探索深さ
    let depth = 1;
    if (level >= 90) depth = 4;
    else if (level >= 66) depth = 3;
    else if (level >= 31) depth = 2;

    // 終盤（残り空きマスが少ない）かつ高レベルなら少し深く読む
    const { empty } = countDiscs(board);
    if (empty <= 10 && level >= 80) {
      depth = Math.min(5, empty);
    }

    // 各合法手のスコアを計算（レベルに応じたランダムノイズを加味）
    const noiseScale = (1 - norm) * 45 + 2.5; // Lv.100でもわずかなノイズで毎回変化
    const scoredMoves = moves.map((move) => {
      const nextBoard = applyMoveToBoard(board, move.index, move.flips, aiPlayer);
      const baseScore = depth <= 1
        ? evaluateBoard(nextBoard, aiPlayer)
        : alphabeta(nextBoard, depth - 1, -Infinity, Infinity, -aiPlayer, aiPlayer);
      const jitter = (Math.random() * 2 - 1) * noiseScale;
      return { move, score: baseScore + jitter };
    });

    // ソフトマックス温度による確率的ランダム選択
    // 温度が高いほど一様ランダムに近く、低いほど高スコアの手が選ばれやすい
    const maxScore = Math.max(...scoredMoves.map((m) => m.score));
    const temperature = Math.max(4, 140 * Math.pow(1 - norm, 2.1) + 4);

    const weights = scoredMoves.map((m) => Math.exp((m.score - maxScore) / temperature));
    const totalWeight = weights.reduce((acc, w) => acc + w, 0);

    let r = Math.random() * totalWeight;
    for (let i = 0; i < scoredMoves.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        return scoredMoves[i].move;
      }
    }
    return scoredMoves[scoredMoves.length - 1].move;
  }

  function getLevelDescription(level) {
    if (level === 1) return '完全ランダム（入門）';
    if (level <= 20) return 'ランダム主体（初級）';
    if (level <= 45) return 'ランダム＋基本戦略（初中級）';
    if (level <= 70) return 'バランス戦略＋ランダム（中級）';
    if (level <= 89) return '先読み戦略＋ランダム（上級）';
    if (level <= 99) return '高精度先読み＋揺らぎ（達人）';
    return '最強クラス＋ランダム揺らぎ（マスター）';
  }

  // ===== UI描画 =====
  function buildBoardDOM() {
    el.board.innerHTML = '';
    for (let i = 0; i < 64; i++) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cell';
      cell.dataset.index = String(i);
      const row = Math.floor(i / 8) + 1;
      const col = String.fromCharCode(65 + (i % 8));
      cell.setAttribute('aria-label', `${col}${row}`);
      cell.addEventListener('click', () => handleCellClick(i));
      el.board.appendChild(cell);
    }
  }

  let is3DInitialized = false;

  function loadSavedViewMode() {
    try {
      const saved = localStorage.getItem('reversi_view_mode');
      if (saved === '2d' || saved === '3d') {
        state.viewMode = saved;
      }
    } catch {
      // ストレージ利用不可環境では無視
    }
  }

  function saveViewMode() {
    try {
      localStorage.setItem('reversi_view_mode', state.viewMode);
    } catch {
      // ストレージ利用不可環境では無視
    }
  }

  function sync3DBoard(placedIndex = -1, flippedIndices = [], forceReset = false) {
    if (!window.Reversi3D || !is3DInitialized) return;
    const validMoves = (!state.isGameOver && !isCpuTurn())
      ? getValidMoves(state.board, state.currentPlayer)
      : [];
    window.Reversi3D.syncState({
      board: state.board,
      validIndices: validMoves.map((m) => m.index),
      showHints: state.showHints,
      lastMoveIndex: state.lastMoveIndex,
      placedIndex,
      flippedIndices,
      forceReset
    });
  }

  function applyViewMode(mode, { persist = true, silent = false } = {}) {
    state.viewMode = mode === '2d' ? '2d' : '3d';
    const is3d = state.viewMode === '3d';
    if (el.boardFrame) el.boardFrame.classList.toggle('is-3d', is3d);
    if (el.btnViewMode) el.btnViewMode.classList.toggle('active', is3d);
    if (el.viewModeLabel) el.viewModeLabel.textContent = is3d ? '3D' : '2D';
    if (window.Reversi3D && is3DInitialized) {
      window.Reversi3D.setVisible(is3d);
      if (is3d) {
        sync3DBoard(-1, [], false);
      }
    }
    if (persist) saveViewMode();
    if (!silent) {
      showToast(is3d ? '3Dビューに切り替えました' : '2Dビューに切り替えました', 1100);
    }
  }

  function init3DBoard() {
    if (is3DInitialized || !window.Reversi3D || !el.board3dWrap || !el.board3dCanvas) return;
    is3DInitialized = true;
    window.Reversi3D.init({
      container: el.board3dWrap,
      canvas: el.board3dCanvas,
      onCellClick: (index) => handleCellClick(index),
      onStatusChange: (status, message) => {
        if (!el.board3dLoading) return;
        if (status === 'ready') {
          el.board3dLoading.classList.add('is-hidden');
        } else {
          el.board3dLoading.textContent = message || '3Dモデル読込中...';
          el.board3dLoading.classList.remove('is-hidden');
        }
      }
    });
    window.Reversi3D.setVisible(state.viewMode === '3d');
    sync3DBoard(-1, [], true);
  }

  function renderBoard(placedIndex = -1, flippedIndices = [], forceReset = false) {
    const cells = el.board.children;
    const validMoves = (!state.isGameOver && !isCpuTurn())
      ? getValidMoves(state.board, state.currentPlayer)
      : [];
    const validSet = new Set(validMoves.map((m) => m.index));
    const flipSet = new Set(flippedIndices);

    el.board.classList.toggle('hide-hints', !state.showHints);

    for (let i = 0; i < 64; i++) {
      const cell = cells[i];
      const val = state.board[i];
      const isValid = validSet.has(i);

      cell.classList.toggle('valid-move', isValid);
      cell.classList.toggle('last-move', i === state.lastMoveIndex);
      cell.disabled = !isValid;

      let disc = cell.firstElementChild;
      if (val === EMPTY) {
        if (disc) cell.innerHTML = '';
      } else {
        if (!disc) {
          disc = document.createElement('div');
          disc.className = `disc ${val === BLACK ? 'is-black' : 'is-white'}`;
          disc.innerHTML = '<div class="disc-face front"></div><div class="disc-face back"></div>';
          if (i === placedIndex) {
            disc.classList.add('place-pop');
          }
          cell.appendChild(disc);
        } else {
          disc.classList.remove('place-pop');
          const shouldBeBlack = val === BLACK;
          disc.classList.toggle('is-black', shouldBeBlack);
          disc.classList.toggle('is-white', !shouldBeBlack);
          if (flipSet.has(i)) {
            // 反転アニメーション用のわずかな遅延を位置ごとに変えて波紋演出
            const delay = Math.min(flippedIndices.indexOf(i) * 35, 220);
            disc.style.transitionDelay = `${delay}ms`;
          } else {
            disc.style.transitionDelay = '0ms';
          }
        }
      }
    }

    sync3DBoard(placedIndex, flippedIndices, forceReset);
  }

  function updateScoreboard() {
    const { black, white } = countDiscs(state.board);
    el.countBlack.textContent = String(black);
    el.countWhite.textContent = String(white);

    if (state.mode === 'cpu') {
      el.labelBlack.textContent = state.humanColor === BLACK ? '黒（あなた）' : `黒（Lv.${state.cpuLevel}）`;
      el.labelWhite.textContent = state.humanColor === WHITE ? '白（あなた）' : `白（Lv.${state.cpuLevel}）`;
      el.modeBadge.textContent = `CPU Lv.${state.cpuLevel}`;
    } else {
      el.labelBlack.textContent = state.pvpNames.black;
      el.labelWhite.textContent = state.pvpNames.white;
      el.modeBadge.textContent = '2人対戦';
    }

    el.playerBlack.classList.toggle('active', !state.isGameOver && state.currentPlayer === BLACK);
    el.playerWhite.classList.toggle('active', !state.isGameOver && state.currentPlayer === WHITE);

    if (state.isGameOver) {
      el.turnText.textContent = '対局終了';
    } else if (state.isCpuThinking) {
      el.turnText.textContent = 'CPU思考中...';
    } else if (state.mode === 'pvp') {
      const activeName = state.currentPlayer === BLACK ? state.pvpNames.black : state.pvpNames.white;
      const shortName = activeName.length > 6 ? `${activeName.slice(0, 6)}…` : activeName;
      el.turnText.textContent = `${shortName}の番`;
    } else {
      el.turnText.textContent = state.currentPlayer === BLACK ? '黒の番' : '白の番';
    }

    el.btnUndo.disabled = state.history.length === 0 || state.isCpuThinking;
  }

  function showToast(message, duration = 1400) {
    clearTimeout(state.toastTimerId);
    el.toast.textContent = message;
    el.toast.classList.add('show');
    state.toastTimerId = setTimeout(() => {
      el.toast.classList.remove('show');
    }, duration);
  }

  // ===== ターン進行・勝敗判定 =====
  function isCpuTurn() {
    return state.mode === 'cpu' && state.currentPlayer !== state.humanColor;
  }

  function handleCellClick(index) {
    if (state.isGameOver || state.isCpuThinking || isCpuTurn()) return;
    const flips = getFlips(state.board, index, state.currentPlayer);
    if (flips.length === 0) return;

    saveHistory();
    executeMove(index, flips);
  }

  function saveHistory() {
    state.history.push({
      board: new Int8Array(state.board),
      currentPlayer: state.currentPlayer,
      lastMoveIndex: state.lastMoveIndex
    });
  }

  function executeMove(index, flips) {
    state.board = applyMoveToBoard(state.board, index, flips, state.currentPlayer);
    state.lastMoveIndex = index;
    playPlaceSound(flips.length);

    // 次の手番へ
    const nextPlayer = -state.currentPlayer;
    const nextMoves = getValidMoves(state.board, nextPlayer);
    const currentMoves = getValidMoves(state.board, state.currentPlayer);
    const counts = countDiscs(state.board);

    if (counts.empty === 0 || (nextMoves.length === 0 && currentMoves.length === 0)) {
      state.isGameOver = true;
      state.isCpuThinking = false;
      renderBoard(index, flips);
      updateScoreboard();
      setTimeout(showGameResult, 520);
      return;
    }

    if (nextMoves.length > 0) {
      state.currentPlayer = nextPlayer;
      renderBoard(index, flips);
      updateScoreboard();
      scheduleCpuIfNeeded();
    } else {
      // 相手が置けないためパス
      const passedName = state.mode === 'pvp'
        ? (nextPlayer === BLACK ? state.pvpNames.black : state.pvpNames.white)
        : (nextPlayer === BLACK ? '黒' : '白');
      renderBoard(index, flips);
      updateScoreboard();
      playPassSound();
      showToast(`${passedName}は置ける場所がないためパス！`, 1600);
      scheduleCpuIfNeeded(950);
    }
  }

  function scheduleCpuIfNeeded(extraDelay = 0) {
    clearTimeout(state.cpuTimerId);
    if (state.isGameOver || !isCpuTurn()) {
      state.isCpuThinking = false;
      updateScoreboard();
      return;
    }

    state.isCpuThinking = true;
    updateScoreboard();
    renderBoard();

    const delay = 420 + Math.floor(Math.random() * 240) + extraDelay;
    state.cpuTimerId = setTimeout(() => {
      if (state.isGameOver || !isCpuTurn()) return;
      const move = chooseCpuMove(state.board, state.currentPlayer, state.cpuLevel);
      state.isCpuThinking = false;
      if (move) {
        executeMove(move.index, move.flips);
      } else {
        updateScoreboard();
      }
    }, delay);
  }

  function showGameResult() {
    const { black, white } = countDiscs(state.board);
    const total = Math.max(1, black + white);
    const blackPct = (black / total) * 100;
    const whitePct = (white / total) * 100;

    el.resultCountBlack.textContent = String(black);
    el.resultCountWhite.textContent = String(white);
    el.resultBarBlack.style.width = `${blackPct}%`;
    el.resultBarWhite.style.width = `${whitePct}%`;

    if (state.mode === 'cpu') {
      el.resultLabelBlack.textContent = state.humanColor === BLACK ? '黒（あなた）' : `黒（CPU Lv.${state.cpuLevel}）`;
      el.resultLabelWhite.textContent = state.humanColor === WHITE ? '白（あなた）' : `白（CPU Lv.${state.cpuLevel}）`;
    } else {
      el.resultLabelBlack.textContent = state.pvpNames.black;
      el.resultLabelWhite.textContent = state.pvpNames.white;
    }

    let isHumanWin = true;
    if (black > white) {
      if (state.mode === 'cpu') {
        const youWin = state.humanColor === BLACK;
        isHumanWin = youWin;
        el.resultTrophy.textContent = youWin ? '🏆' : '🤖';
        el.resultSubtitle.textContent = youWin ? 'あなたの勝ち！' : `CPU (Lv.${state.cpuLevel}) の勝ち！`;
      } else {
        el.resultTrophy.textContent = '🏆';
        el.resultSubtitle.textContent = `${state.pvpNames.black} の勝ち！`;
      }
    } else if (white > black) {
      if (state.mode === 'cpu') {
        const youWin = state.humanColor === WHITE;
        isHumanWin = youWin;
        el.resultTrophy.textContent = youWin ? '🏆' : '🤖';
        el.resultSubtitle.textContent = youWin ? 'あなたの勝ち！' : `CPU (Lv.${state.cpuLevel}) の勝ち！`;
      } else {
        el.resultTrophy.textContent = '🏆';
        el.resultSubtitle.textContent = `${state.pvpNames.white} の勝ち！`;
      }
    } else {
      el.resultTrophy.textContent = '🤝';
      el.resultSubtitle.textContent = '引き分け！';
    }

    playFinishSound(isHumanWin);
    el.resultModal.classList.add('open');
  }

  // ===== ゲーム開始・待った・リセット =====
  function startNewGame() {
    clearTimeout(state.cpuTimerId);
    state.board = createInitialBoard();
    state.currentPlayer = BLACK;
    state.isGameOver = false;
    state.isCpuThinking = false;
    state.hasStartedOnce = true;
    state.lastMoveIndex = -1;
    state.history = [];

    el.titleScreen.classList.add('is-hidden');
    el.cpuSetupScreen.classList.add('is-hidden');
    el.pvpSetupScreen.classList.add('is-hidden');
    el.resultModal.classList.remove('open');

    // 盤面の石を初期化して再描画
    const cells = el.board.children;
    for (let i = 0; i < cells.length; i++) {
      cells[i].innerHTML = '';
    }
    renderBoard(-1, [], true);
    updateScoreboard();
    scheduleCpuIfNeeded(250);
  }

  function undoMove() {
    if (state.history.length === 0 || state.isCpuThinking) return;
    clearTimeout(state.cpuTimerId);
    const prev = state.history.pop();
    state.board = prev.board;
    state.currentPlayer = prev.currentPlayer;
    state.lastMoveIndex = prev.lastMoveIndex;
    state.isGameOver = false;
    el.resultModal.classList.remove('open');

    // DOMの石を整合させるため一度クリアして再描画
    const cells = el.board.children;
    for (let i = 0; i < cells.length; i++) {
      cells[i].innerHTML = '';
    }
    renderBoard(-1, [], true);
    updateScoreboard();
    showToast('1手戻しました', 1000);
  }

  // ===== タイトル画面・CPU設定画面制御 =====
  function syncDraftUI() {
    el.cpuLevelSlider.value = String(draftSettings.cpuLevel);
    el.cpuLevelInput.value = String(draftSettings.cpuLevel);
    el.cpuLevelDesc.textContent = getLevelDescription(draftSettings.cpuLevel);

    el.presetBtns.forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.level) === draftSettings.cpuLevel);
    });

    el.colorBlackBtn.classList.toggle('active', draftSettings.humanColor === BLACK);
    el.colorWhiteBtn.classList.toggle('active', draftSettings.humanColor === WHITE);

    el.btnResumeGame.classList.toggle('hidden', !state.hasStartedOnce || state.isGameOver);
  }

  function openTitleScreen() {
    draftSettings.mode = state.mode;
    draftSettings.cpuLevel = state.cpuLevel;
    draftSettings.humanColor = state.humanColor;
    syncDraftUI();
    el.resultModal.classList.remove('open');
    el.cpuSetupScreen.classList.add('is-hidden');
    el.pvpSetupScreen.classList.add('is-hidden');
    el.titleScreen.classList.remove('is-hidden');
  }

  function openCpuSetupScreen() {
    draftSettings.mode = 'cpu';
    syncDraftUI();
    el.titleScreen.classList.add('is-hidden');
    el.pvpSetupScreen.classList.add('is-hidden');
    el.cpuSetupScreen.classList.remove('is-hidden');
  }

  function openPvpSetupScreen() {
    draftSettings.mode = 'pvp';
    el.pvpNameBlack.value = state.pvpNames.black === 'プレイヤー1' ? '' : state.pvpNames.black;
    el.pvpNameWhite.value = state.pvpNames.white === 'プレイヤー2' ? '' : state.pvpNames.white;
    el.titleScreen.classList.add('is-hidden');
    el.cpuSetupScreen.classList.add('is-hidden');
    el.pvpSetupScreen.classList.remove('is-hidden');
  }

  function loadSavedPvpNames() {
    try {
      const savedBlack = localStorage.getItem('reversi_pvp_black');
      const savedWhite = localStorage.getItem('reversi_pvp_white');
      if (savedBlack && savedBlack.trim()) state.pvpNames.black = savedBlack.trim().slice(0, 12);
      if (savedWhite && savedWhite.trim()) state.pvpNames.white = savedWhite.trim().slice(0, 12);
    } catch {
      // ストレージ利用不可環境では無視
    }
  }

  function savePvpNames() {
    try {
      localStorage.setItem('reversi_pvp_black', state.pvpNames.black);
      localStorage.setItem('reversi_pvp_white', state.pvpNames.white);
    } catch {
      // ストレージ利用不可環境では無視
    }
  }

  function setDraftLevel(val) {
    const clamped = Math.max(1, Math.min(100, Math.round(Number(val) || 1)));
    draftSettings.cpuLevel = clamped;
    syncDraftUI();
  }

  // ===== イベント登録 =====
  function bindEvents() {
    // タイトル画面：対戦モード選択
    el.btnSelectCpu.addEventListener('click', () => {
      ensureAudioContext();
      openCpuSetupScreen();
    });
    el.btnSelectPvp.addEventListener('click', () => {
      ensureAudioContext();
      openPvpSetupScreen();
    });
    el.btnResumeGame.addEventListener('click', () => {
      el.titleScreen.classList.add('is-hidden');
      el.cpuSetupScreen.classList.add('is-hidden');
      el.pvpSetupScreen.classList.add('is-hidden');
    });

    // 2人プレイ設定画面：戻る・入れ替え・開始
    el.btnBackFromPvp.addEventListener('click', () => {
      el.pvpSetupScreen.classList.add('is-hidden');
      el.titleScreen.classList.remove('is-hidden');
    });
    el.btnSwapNames.addEventListener('click', () => {
      const tmp = el.pvpNameBlack.value;
      el.pvpNameBlack.value = el.pvpNameWhite.value;
      el.pvpNameWhite.value = tmp;
    });
    el.btnStartPvpGame.addEventListener('click', () => {
      ensureAudioContext();
      const blackName = el.pvpNameBlack.value.trim().slice(0, 12) || 'プレイヤー1';
      const whiteName = el.pvpNameWhite.value.trim().slice(0, 12) || 'プレイヤー2';
      state.pvpNames.black = blackName;
      state.pvpNames.white = whiteName;
      savePvpNames();
      state.mode = 'pvp';
      startNewGame();
    });

    // CPU設定画面：戻る＆開始
    el.btnBackToTitle.addEventListener('click', () => {
      el.cpuSetupScreen.classList.add('is-hidden');
      el.titleScreen.classList.remove('is-hidden');
    });
    el.btnStartCpuGame.addEventListener('click', () => {
      ensureAudioContext();
      state.mode = 'cpu';
      state.cpuLevel = draftSettings.cpuLevel;
      state.humanColor = draftSettings.humanColor;
      startNewGame();
    });

    // CPUレベル操作
    el.cpuLevelSlider.addEventListener('input', (e) => {
      setDraftLevel(e.target.value);
    });
    el.cpuLevelInput.addEventListener('change', (e) => {
      setDraftLevel(e.target.value);
    });
    el.presetBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        setDraftLevel(btn.dataset.level);
      });
    });

    // 石の色選択
    el.colorBlackBtn.addEventListener('click', () => {
      draftSettings.humanColor = BLACK;
      syncDraftUI();
    });
    el.colorWhiteBtn.addEventListener('click', () => {
      draftSettings.humanColor = WHITE;
      syncDraftUI();
    });

    // ヘッダー & フッター操作
    if (el.btnViewMode) {
      el.btnViewMode.addEventListener('click', () => {
        applyViewMode(state.viewMode === '3d' ? '2d' : '3d');
      });
    }

    if (el.btnCamAngle) {
      el.btnCamAngle.addEventListener('click', () => {
        if (!window.Reversi3D || !is3DInitialized) return;
        const isTop = window.Reversi3D.toggleTopView();
        el.btnCamAngle.textContent = isTop ? '📐 斜め' : '📐 真上';
      });
    }

    if (el.btnCamReset) {
      el.btnCamReset.addEventListener('click', () => {
        if (!window.Reversi3D || !is3DInitialized) return;
        window.Reversi3D.resetCamera();
        if (el.btnCamAngle) el.btnCamAngle.textContent = '📐 真上';
      });
    }

    el.btnSound.addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      el.soundIcon.textContent = state.soundEnabled ? '🔊' : '🔇';
      el.btnSound.classList.toggle('active', state.soundEnabled);
    });

    el.btnHint.addEventListener('click', () => {
      state.showHints = !state.showHints;
      el.btnHint.classList.toggle('active', state.showHints);
      renderBoard();
    });

    el.btnMenu.addEventListener('click', openTitleScreen);
    el.btnNewGame.addEventListener('click', openTitleScreen);
    el.btnUndo.addEventListener('click', undoMove);
    el.btnRestart.addEventListener('click', () => {
      startNewGame();
      showToast('最初からやり直しました', 1000);
    });

    // 結果モーダル
    el.btnResultRematch.addEventListener('click', startNewGame);
    el.btnResultMenu.addEventListener('click', openTitleScreen);
  }

  // ===== スプラッシュ画面制御 =====
  function initSplashScreen() {
    if (!el.splashScreen) return;
    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      el.splashScreen.classList.add('fade-out');
      setTimeout(() => {
        el.splashScreen.remove();
      }, 500);
    };

    el.splashScreen.addEventListener('click', dismiss, { once: true });
    setTimeout(dismiss, 1650);
  }

  // ===== PWA Service Worker 登録（起動・復帰時に自動更新） =====
  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      let hasReloaded = false;
      const hadController = Boolean(navigator.serviceWorker.controller);

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        // 既にPWA制御下だった端末で新しいSWへ切り替わったら即リロードして最新化
        if (!hadController || hasReloaded) return;
        hasReloaded = true;
        window.location.reload();
      });

      let registration = null;
      let lastUpdateCheck = 0;

      const activateWaiting = (reg) => {
        if (reg && reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      };

      const checkForUpdates = (force = false) => {
        if (!registration) return;
        const now = Date.now();
        if (!force && now - lastUpdateCheck < 10000) return;
        lastUpdateCheck = now;
        registration.update().catch(() => {});
        activateWaiting(registration);
      };

      window.addEventListener('load', () => {
        navigator.serviceWorker
          .register('./sw.js', { updateViaCache: 'none' })
          .then((reg) => {
            registration = reg;
            activateWaiting(reg);

            reg.addEventListener('updatefound', () => {
              const newWorker = reg.installing;
              if (!newWorker) return;
              newWorker.addEventListener('statechange', () => {
                if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                  newWorker.postMessage({ type: 'SKIP_WAITING' });
                }
              });
            });

            checkForUpdates(true);
          })
          .catch(() => {
            // 登録不可環境では静かに無視
          });
      });

      // PWAをホーム画面から再度開いた時・バックグラウンド復帰時に最新チェック
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          checkForUpdates(false);
        }
      });
      window.addEventListener('pageshow', (event) => {
        if (event.persisted) {
          checkForUpdates(true);
        }
      });
      window.addEventListener('online', () => {
        checkForUpdates(true);
      });
    }
  }

  // ===== 初期化 =====
  function init() {
    registerServiceWorker();
    loadSavedPvpNames();
    loadSavedViewMode();
    initSplashScreen();
    buildBoardDOM();
    bindEvents();
    state.board = createInitialBoard();
    applyViewMode(state.viewMode, { persist: false, silent: true });
    if (window.Reversi3D) {
      init3DBoard();
    } else {
      window.addEventListener('reversi3d-ready', init3DBoard, { once: true });
    }
    renderBoard(-1, [], true);
    updateScoreboard();
    syncDraftUI();
    el.btnSound.classList.add('active');
  }

  init();
})();
