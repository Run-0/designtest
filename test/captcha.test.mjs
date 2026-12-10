import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createSliderCaptchaService } from '../captcha.mjs';

function makeHumanTrail(targetX, steps = 10, totalMs = 320) {
  const trail = [];
  for (let i = 0; i <= steps; i += 1) {
    const ratio = i / steps;
    const x = Number((targetX * ratio).toFixed(1));
    const y = 320 + Math.round(Math.sin(ratio * Math.PI) * 3);
    const t = Math.round(totalMs * ratio);
    trail.push([x, y, t]);
  }
  return trail;
}

test('SliderCaptchaService：拒绝泄露 targetX、拦截机器瞬移轨迹与暴力试错、签发严格单次绑定 IP 令牌', () => {
  let now = 1_700_000_000_000;
  let captured = null;
  const svc = createSliderCaptchaService({
    secret: randomBytes(32),
    clock: () => now,
    onChallengeCreated: info => { captured = info; },
  });

  const c1 = svc.createChallenge('127.0.0.1');
  assert.ok(c1.challengeId);
  assert.equal('targetX' in c1, false, '出题响应绝不能向前端泄露 targetX');
  assert.ok(c1.bgImage.startsWith('data:image/svg+xml;base64,'));
  assert.ok(c1.pieceImage.startsWith('data:image/svg+xml;base64,'));

  // 1. 即使坐标完全正确，0ms 瞬移或过短机器轨迹仍被拦截
  assert.throws(
    () => svc.verifyChallenge('127.0.0.1', {
      challengeId: c1.challengeId,
      offsetX: captured.targetX,
      durationMs: 25,
      trail: [[0, 300, 0], [captured.targetX, 300, 25]],
    }),
    err => err.status === 400 && err.code === 'CAPTCHA_MISMATCH',
  );

  // 2. 连续 3 次错位后题目立即作废要求刷新（防暴力遍历 X）
  assert.throws(
    () => svc.verifyChallenge('127.0.0.1', {
      challengeId: c1.challengeId,
      offsetX: 25,
      durationMs: 300,
      trail: makeHumanTrail(25),
    }),
    err => err.status === 400 && err.code === 'CAPTCHA_MISMATCH',
  );
  assert.throws(
    () => svc.verifyChallenge('127.0.0.1', {
      challengeId: c1.challengeId,
      offsetX: 30,
      durationMs: 300,
      trail: makeHumanTrail(30),
    }),
    err => err.status === 400 && err.code === 'CAPTCHA_REFRESH',
  );
  assert.throws(
    () => svc.verifyChallenge('127.0.0.1', {
      challengeId: c1.challengeId,
      offsetX: captured.targetX,
      durationMs: 320,
      trail: makeHumanTrail(captured.targetX),
    }),
    err => err.status === 400 && err.code === 'CAPTCHA_EXPIRED',
  );

  // 3. 正常人类拖动在 ±6px 容差内通过，签发单次令牌且绑定 IP、防重放
  const c2 = svc.createChallenge('127.0.0.1');
  const humanX = captured.targetX + 3;
  const verified = svc.verifyChallenge('127.0.0.1', {
    challengeId: c2.challengeId,
    offsetX: humanX,
    durationMs: 340,
    trail: makeHumanTrail(humanX, 10, 340),
  });
  assert.equal(verified.ok, true);
  assert.ok(verified.captchaToken);

  // 跨 IP 盗用拦截
  assert.throws(
    () => svc.consumeToken('10.0.0.88', verified.captchaToken),
    err => err.status === 400,
  );

  // 重新验证拿一张合法令牌，测试严格单次消费
  const c3 = svc.createChallenge('127.0.0.1');
  const v3 = svc.verifyChallenge('127.0.0.1', {
    challengeId: c3.challengeId,
    offsetX: captured.targetX,
    durationMs: 350,
    trail: makeHumanTrail(captured.targetX, 10, 350),
  });
  assert.equal(svc.consumeToken('127.0.0.1', v3.captchaToken), true);
  assert.throws(
    () => svc.consumeToken('127.0.0.1', v3.captchaToken),
    err => err.status === 400,
  );
});
