import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { InputError } from './domain.mjs';

const STAGE_W = 310;
const STAGE_H = 156;
const TILE_SIZE = 60;
const PIECE_SIZE = 44;
const PAD_X = 4;
const PAD_Y = 12;
const TOLERANCE_PX = 6;
const CHALLENGE_TTL_MS = 120_000;
const TOKEN_TTL_MS = 180_000;
const MAX_ATTEMPTS = 3;
const MAX_PENDING_MAP = 2000;

const PALETTES = [
  ['#dbeafe', '#e0e7ff', '#fce7f3', '#60a5fa', '#818cf8', '#f472b6'],
  ['#d1fae5', '#e0f2fe', '#ede9fe', '#34d399', '#38bdf8', '#a78bfa'],
  ['#fef3c7', '#ffedd5', '#fce7f3', '#fbbf24', '#fb923c', '#f472b6'],
  ['#e0f2fe', '#cffafe', '#f3e8ff', '#0ea5e9', '#06b6d4', '#a855f7'],
  ['#e2e8f0', '#dbeafe', '#fae8ff', '#64748b', '#3b82f6', '#c084fc'],
];

function buildJigsawPath(x, y) {
  const s = PIECE_SIZE;
  const r = 8;
  const h = s / 2;
  // 经典拼图块：顶边外凸半圆、右边外凸半圆、底边平滑、左边内凹半圆
  return [
    `M ${x} ${y}`,
    `L ${x + h - r} ${y}`,
    `A ${r} ${r} 0 1 1 ${x + h + r} ${y}`,
    `L ${x + s} ${y}`,
    `L ${x + s} ${y + h - r}`,
    `A ${r} ${r} 0 1 1 ${x + s} ${y + h + r}`,
    `L ${x + s} ${y + s}`,
    `L ${x} ${y + s}`,
    `L ${x} ${y + h + r}`,
    `A ${r} ${r} 0 1 0 ${x} ${y + h - r}`,
    'Z',
  ].join(' ');
}

function buildArtworkLayer(seed) {
  const [c1, c2, c3, a1, a2, a3] = PALETTES[seed.paletteIdx];
  const waveY1 = 92 + seed.waveShift;
  const waveY2 = 114 - Math.round(seed.waveShift / 2);
  const gridLines = [];
  for (let gx = 28; gx < STAGE_W; gx += 32) {
    gridLines.push(`<line x1="${gx}" y1="0" x2="${gx}" y2="${STAGE_H}" stroke="rgba(15,23,42,0.05)" stroke-width="1"/>`);
  }
  for (let gy = 26; gy < STAGE_H; gy += 32) {
    gridLines.push(`<line x1="0" y1="${gy}" x2="${STAGE_W}" y2="${gy}" stroke="rgba(15,23,42,0.05)" stroke-width="1"/>`);
  }

  return `
    <defs>
      <linearGradient id="bg-g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c1}"/>
        <stop offset="52%" stop-color="${c2}"/>
        <stop offset="100%" stop-color="${c3}"/>
      </linearGradient>
      <radialGradient id="orb-1" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${a1}" stop-opacity="0.55"/>
        <stop offset="100%" stop-color="${a1}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="orb-2" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${a2}" stop-opacity="0.48"/>
        <stop offset="100%" stop-color="${a2}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="orb-3" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${a3}" stop-opacity="0.44"/>
        <stop offset="100%" stop-color="${a3}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="${STAGE_W}" height="${STAGE_H}" fill="url(#bg-g)"/>
    ${gridLines.join('')}
    <circle cx="${seed.orb1X}" cy="${seed.orb1Y}" r="76" fill="url(#orb-1)"/>
    <circle cx="${seed.orb2X}" cy="${seed.orb2Y}" r="82" fill="url(#orb-2)"/>
    <circle cx="${seed.orb3X}" cy="${seed.orb3Y}" r="68" fill="url(#orb-3)"/>
    <path d="M 0 ${waveY1} Q 85 ${waveY1 - 36} 165 ${waveY1 - 6} T ${STAGE_W} ${waveY1 - 14} L ${STAGE_W} ${STAGE_H} L 0 ${STAGE_H} Z" fill="${a1}" fill-opacity="0.22"/>
    <path d="M 0 ${waveY2} Q 95 ${waveY2 + 24} 195 ${waveY2 - 18} T ${STAGE_W} ${waveY2 + 8} L ${STAGE_W} ${STAGE_H} L 0 ${STAGE_H} Z" fill="${a2}" fill-opacity="0.26"/>
    <rect x="${seed.cardX}" y="${seed.cardY}" width="54" height="32" rx="9" fill="rgba(255,255,255,0.45)" stroke="rgba(255,255,255,0.75)" stroke-width="1"/>
    <circle cx="${seed.dotX}" cy="${seed.dotY}" r="14" fill="rgba(255,255,255,0.36)" stroke="rgba(255,255,255,0.68)" stroke-width="1"/>
    <polygon points="${seed.triX},${seed.triY} ${seed.triX + 26},${seed.triY + 34} ${seed.triX - 20},${seed.triY + 30}" fill="${a3}" fill-opacity="0.24"/>
  `;
}

function toSvgDataUri(svg) {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

function renderCaptchaSvgs(targetX, targetY) {
  const seed = {
    paletteIdx: randomInt(0, PALETTES.length),
    waveShift: randomInt(-14, 15),
    orb1X: randomInt(32, 110),
    orb1Y: randomInt(22, 84),
    orb2X: randomInt(140, 260),
    orb2Y: randomInt(26, 98),
    orb3X: randomInt(90, 220),
    orb3Y: randomInt(92, 148),
    cardX: randomInt(20, 226),
    cardY: randomInt(18, 96),
    dotX: randomInt(38, 270),
    dotY: randomInt(24, 128),
    triX: randomInt(44, 264),
    triY: randomInt(22, 96),
  };

  // 使用随机 viewBox 偏移与浅色干扰凹槽，不向前端暴露明文 targetX
  const vbShiftX = randomInt(10, 90);
  const vbShiftY = randomInt(10, 60);
  const slotPath = buildJigsawPath(targetX + PAD_X + vbShiftX, targetY + PAD_Y + vbShiftY);
  const decoyX = targetX > 170 ? randomInt(36, 88) : randomInt(212, 250);
  const decoyY = randomInt(22, 92);
  const decoyPath = buildJigsawPath(decoyX + PAD_X + vbShiftX, decoyY + PAD_Y + vbShiftY);

  const artwork = buildArtworkLayer(seed);
  const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${STAGE_W}" height="${STAGE_H}" viewBox="${vbShiftX} ${vbShiftY} ${STAGE_W} ${STAGE_H}">
    <g transform="translate(${vbShiftX},${vbShiftY})">${artwork}</g>
    <path d="${decoyPath}" fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.28)" stroke-width="1"/>
    <path d="${slotPath}" fill="rgba(15,23,42,0.42)" stroke="rgba(255,255,255,0.82)" stroke-width="1.4"/>
  </svg>`;

  const piecePath = buildJigsawPath(PAD_X, PAD_Y);
  const pieceSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE_SIZE}" height="${TILE_SIZE}" viewBox="0 0 ${TILE_SIZE} ${TILE_SIZE}">
    <defs>
      <clipPath id="piece-clip"><path d="${piecePath}"/></clipPath>
      <filter id="piece-glow" x="-15%" y="-15%" width="130%" height="130%">
        <feDropShadow dx="0" dy="2" stdDeviation="2.2" flood-color="#0f172a" flood-opacity="0.34"/>
      </filter>
    </defs>
    <g filter="url(#piece-glow)">
      <g clip-path="url(#piece-clip)">
        <g transform="translate(${-targetX},${-targetY})">${artwork}</g>
      </g>
      <path d="${piecePath}" fill="none" stroke="rgba(255,255,255,0.95)" stroke-width="1.8"/>
    </g>
  </svg>`;

  return {
    bgImage: toSvgDataUri(bgSvg),
    pieceImage: toSvgDataUri(pieceSvg),
  };
}

function validateHumanTrail(trail, offsetX, durationMs) {
  if (!Number.isFinite(durationMs) || durationMs < 180 || durationMs > 25_000) {
    return false;
  }
  if (!Array.isArray(trail) || trail.length < 5 || trail.length > 400) {
    return false;
  }
  const distinctX = new Set();
  let prevT = -Infinity;
  let firstX = null;
  let lastX = null;
  let firstT = null;
  let lastT = null;

  for (const pt of trail) {
    if (!Array.isArray(pt) || pt.length < 3) return false;
    const [x, y, t] = pt;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(t)) return false;
    if (t < prevT) return false;
    prevT = t;
    if (firstX === null) {
      firstX = x;
      firstT = t;
    }
    lastX = x;
    lastT = t;
    distinctX.add(Math.round(x));
  }

  if (distinctX.size < 4) return false;
  if (firstX > 28) return false;
  if (Math.abs(lastX - offsetX) > 14) return false;
  if (lastT - firstT < 120) return false;
  return true;
}

export function createSliderCaptchaService({
  secret,
  clock = () => Date.now(),
  limiter = null,
  onChallengeCreated = null,
} = {}) {
  const hmacKey = Buffer.isBuffer(secret) ? secret : Buffer.from(String(secret || 'captcha-fallback-key'), 'utf8');
  const challenges = new Map();
  const issuedTokens = new Map();

  function prune(nowMs) {
    for (const [id, entry] of challenges) {
      if (entry.expiresAt <= nowMs) challenges.delete(id);
    }
    for (const [id, entry] of issuedTokens) {
      if (entry.expiresAt <= nowMs) issuedTokens.delete(id);
    }
    while (challenges.size > MAX_PENDING_MAP) {
      const oldest = challenges.keys().next().value;
      challenges.delete(oldest);
    }
    while (issuedTokens.size > MAX_PENDING_MAP) {
      const oldest = issuedTokens.keys().next().value;
      issuedTokens.delete(oldest);
    }
  }

  function signTokenId(tokenId, ip) {
    return createHmac('sha256', hmacKey).update(`${tokenId}|${ip}`).digest('base64url');
  }

  function createChallenge(ip) {
    if (limiter) {
      limiter.consumeWindow('captcha-create-ip', ip, {
        limit: 40,
        windowMs: 60_000,
        message: '获取安全验证过于频繁，请稍后再试',
      });
    }
    const nowMs = clock();
    prune(nowMs);
    const challengeId = randomUUID();
    const targetX = randomInt(98, 234);
    const targetY = randomInt(20, 82);
    const { bgImage, pieceImage } = renderCaptchaSvgs(targetX, targetY);

    challenges.set(challengeId, {
      ip,
      targetX,
      targetY,
      attempts: 0,
      expiresAt: nowMs + CHALLENGE_TTL_MS,
    });
    onChallengeCreated?.({ challengeId, targetX, targetY, ip });

    return {
      challengeId,
      bgImage,
      pieceImage,
      y: targetY,
      width: STAGE_W,
      height: STAGE_H,
      tileSize: TILE_SIZE,
      maxOffset: STAGE_W - TILE_SIZE,
    };
  }

  function verifyChallenge(ip, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new InputError('人机验证参数无效。');
    }
    if (limiter) {
      limiter.consumeWindow('captcha-verify-ip', ip, {
        limit: 45,
        windowMs: 60_000,
        message: '安全验证尝试过于频繁，请稍后再试',
      });
    }
    const challengeId = typeof input.challengeId === 'string' ? input.challengeId.trim() : '';
    const offsetX = Number(input.offsetX);
    const durationMs = Number(input.durationMs);
    const trail = input.trail;

    const nowMs = clock();
    prune(nowMs);
    const entry = challenges.get(challengeId);
    if (!entry || entry.expiresAt <= nowMs || entry.ip !== ip) {
      challenges.delete(challengeId);
      const err = new InputError('验证已过期，请刷新拼图重试。', 400);
      err.code = 'CAPTCHA_EXPIRED';
      throw err;
    }

    const posOk = Number.isFinite(offsetX) && Math.abs(offsetX - entry.targetX) <= TOLERANCE_PX;
    const humanOk = validateHumanTrail(trail, offsetX, durationMs);
    if (!posOk || !humanOk) {
      entry.attempts += 1;
      const exhausted = entry.attempts >= MAX_ATTEMPTS;
      if (exhausted) challenges.delete(challengeId);
      const err = new InputError(
        exhausted ? '多次未对齐，已刷新拼图。' : '未对齐缺口，请重试。',
        400,
      );
      err.code = exhausted ? 'CAPTCHA_REFRESH' : 'CAPTCHA_MISMATCH';
      throw err;
    }

    challenges.delete(challengeId);
    const tokenId = randomBytes(18).toString('base64url');
    const sig = signTokenId(tokenId, ip);
    issuedTokens.set(tokenId, {
      ip,
      expiresAt: nowMs + TOKEN_TTL_MS,
    });
    return {
      ok: true,
      captchaToken: `${tokenId}.${sig}`,
    };
  }

  function consumeToken(ip, rawToken) {
    if (typeof rawToken !== 'string' || !rawToken.includes('.')) {
      throw new InputError('请先完成人机验证后再发送验证码。', 400);
    }
    const [tokenId, sig] = rawToken.trim().split('.', 2);
    if (!tokenId || !sig) {
      throw new InputError('人机验证凭证无效，请重新验证。', 400);
    }
    const nowMs = clock();
    prune(nowMs);
    const entry = issuedTokens.get(tokenId);
    if (!entry || entry.expiresAt <= nowMs || entry.ip !== ip) {
      issuedTokens.delete(tokenId);
      throw new InputError('人机验证已过期或已使用，请重新验证。', 400);
    }
    const expectedSig = signTokenId(tokenId, ip);
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      issuedTokens.delete(tokenId);
      throw new InputError('人机验证凭证校验失败，请重新验证。', 400);
    }
    // 严格单次消费：同一张通行证绝不可用于重复发信
    issuedTokens.delete(tokenId);
    return true;
  }

  function peekChallengeTarget(challengeId) {
    const entry = challenges.get(challengeId);
    return entry ? { targetX: entry.targetX, targetY: entry.targetY } : null;
  }

  return {
    createChallenge,
    verifyChallenge,
    consumeToken,
    peekChallengeTarget,
  };
}
