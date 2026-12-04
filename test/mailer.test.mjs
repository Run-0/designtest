import test from 'node:test';
import assert from 'node:assert/strict';
import { createMailer } from '../mailer.mjs';

test('mailer：console 模式不外发且通知测试回调；smtp 模式传 465 SSL 参数并防头注入与报错脱敏', async () => {
  const sentConsole = [];
  const consoleMailer = createMailer({
    mailMode: 'console',
    onDevMail: entry => sentConsole.push(entry),
  });
  const res1 = await consoleMailer.sendVerificationCode({ to: 'a@example.com', purpose: 'register', code: '123456' });
  assert.equal(res1.mode, 'console');
  assert.equal(sentConsole.length, 1);
  assert.equal(sentConsole[0].code, '123456');

  let capturedTransportOpts = null;
  const capturedMails = [];
  const smtpMailer = createMailer({
    mailMode: 'smtp',
    smtp: {
      host: 'smtp.qq.com',
      port: 465,
      secure: true,
      user: 'sender@qq.com',
      pass: 'super-secret-auth-code',
      fromName: '工作台\r\nBcc: evil@attacker.com',
    },
    transportFactory(opts) {
      capturedTransportOpts = opts;
      return {
        async sendMail(msg) {
          capturedMails.push(msg);
          return { messageId: 'm1' };
        },
      };
    },
  });

  const res2 = await smtpMailer.sendVerificationCode({ to: 'user@163.com', purpose: 'reset_password', code: '654321' });
  assert.equal(res2.mode, 'smtp');
  assert.equal(capturedTransportOpts.port, 465);
  assert.equal(capturedTransportOpts.secure, true);
  assert.equal(capturedMails[0].from.includes('\r'), false);
  assert.equal(capturedMails[0].from.includes('\n'), false);
  assert.ok(capturedMails[0].text.includes('654321'));

  const failingMailer = createMailer({
    mailMode: 'smtp',
    smtp: { host: 'smtp.qq.com', port: 465, secure: true, user: 'sender@qq.com', pass: 'secret-auth', fromName: 'Test' },
    transportFactory() {
      return {
        async sendMail() {
          throw new Error('535 Error: authentication failed secret-auth');
        },
      };
    },
  });

  await assert.rejects(
    () => failingMailer.sendVerificationCode({ to: 'u@qq.com', purpose: 'register', code: '111222' }),
    err => err.status === 502 && !err.message.includes('secret-auth'),
  );
});
