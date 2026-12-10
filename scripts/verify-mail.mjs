import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeDotEnv } from '../env-config.mjs';
import { createMailer } from '../mailer.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

function parseArgs(argv) {
  let to = '';
  let dryOnly = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--to' && argv[i + 1]) {
      to = String(argv[i + 1]).trim();
      i += 1;
    } else if (argv[i] === '--verify-only') {
      dryOnly = true;
    }
  }
  return { to, dryOnly };
}

function isPlaceholder(val) {
  const s = String(val || '').trim();
  return !s || /^请填写|^your_|^example@/i.test(s);
}

async function main() {
  const { to, dryOnly } = parseArgs(process.argv.slice(2));
  const env = mergeDotEnv(process.env, { rootDir: ROOT });
  const host = (env.SMTP_HOST || 'smtp.163.com').trim();
  const port = Number(env.SMTP_PORT || 465);
  const secure = env.SMTP_SECURE === undefined
    ? port === 465
    : !(env.SMTP_SECURE === '0' || String(env.SMTP_SECURE).toLowerCase() === 'false');
  const user = (env.SMTP_USER || '').trim();
  const pass = String(env.SMTP_PASS || '').trim();
  const fromName = (env.MAIL_FROM_NAME || '内容运营工作台').trim() || '内容运营工作台';

  if (isPlaceholder(user) || isPlaceholder(pass)) {
    console.error('尚未填好发信邮箱配置：请打开项目根目录 .env 文件，把 SMTP_USER 改成你的完整网易邮箱（如 xxx@163.com），把 SMTP_PASS 改成 16 位客户端授权码后再运行 npm run test:mail。');
    process.exitCode = 1;
    return;
  }

  const mailer = createMailer({
    mailMode: 'smtp',
    smtp: { host, port, secure, user, pass, fromName },
  });

  try {
    console.log(`正在校验发信通道：${host}:${port}（SSL=${secure ? '开启' : '关闭'}，发信账号=${user}）...`);
    await mailer.verifyConnection();
    console.log('1/2 邮箱服务器握手与授权码认证通过！');

    if (dryOnly) {
      console.log('已指定 --verify-only，跳过发送测试邮件。');
      return;
    }

    const recipient = to || user;
    const testCode = String(Math.floor(100000 + Math.random() * 900000));
    console.log(`正在向 ${recipient} 发送一封测试验证码邮件...`);
    await mailer.sendVerificationCode({
      to: recipient,
      purpose: 'login',
      code: testCode,
      expiresMinutes: 10,
    });
    console.log(`2/2 测试邮件已成功发出！请到 ${recipient} 收件箱（或垃圾箱）查收验证码 ${testCode}。`);
  } catch (error) {
    console.error('测信失败：' + (error?.message || String(error)));
    process.exitCode = 1;
  } finally {
    mailer.close();
  }
}

await main();
