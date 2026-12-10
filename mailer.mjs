import nodemailer from 'nodemailer';
import { InputError } from './domain.mjs';

const PURPOSE_COPY = {
  register: {
    subject: '【内容运营工作台】邮箱注册验证码',
    action: '注册账号',
  },
  login: {
    subject: '【内容运营工作台】邮箱登录验证码',
    action: '登录账号',
  },
  reset_password: {
    subject: '【内容运营工作台】重置密码验证码',
    action: '重置登录密码',
  },
};

function classifySmtpError(error) {
  const code = Number(error?.responseCode || 0);
  const netCode = String(error?.code || '').toUpperCase();
  const raw = String(error?.response || error?.message || '');
  if (code === 535 || /authentication failed|535/i.test(raw)) {
    return '发信邮箱认证失败（535）：请确认在网易/QQ 邮箱网页版已开启 IMAP/SMTP 服务，且 .env 中的 SMTP_PASS 填的是 16 位「客户端授权码」而非登录密码。';
  }
  if (code === 554 || /554\s*DT:SPM/i.test(raw)) {
    return '邮件被发信服务器拦截（554）：请确认 SMTP_USER 填写了完整邮箱地址，且发件频率未触发网易邮箱反垃圾限制。';
  }
  if (['ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET'].includes(netCode)) {
    return `无法连接发信服务器（${netCode}）：请检查本机网络以及 SMTP_HOST / SMTP_PORT=465 / SMTP_SECURE=true 配置。`;
  }
  return '验证码邮件发送失败，请检查收件邮箱是否正确，或核对发信邮箱授权码与 465 SSL 配置。';
}

function sanitizeHeaderValue(value, fallback) {
  const clean = String(value || '').replace(/[\r\n\0<>"]/g, '').trim();
  return clean ? clean.slice(0, 60) : fallback;
}

export function createMailer({
  mailMode = 'console',
  smtp = null,
  transportFactory = null,
  onDevMail = null,
} = {}) {
  let cachedTransport = null;

  function getTransport() {
    if (cachedTransport) return cachedTransport;
    if (transportFactory) {
      cachedTransport = transportFactory(smtp);
      return cachedTransport;
    }
    cachedTransport = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: {
        user: smtp.user,
        pass: smtp.pass,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
    return cachedTransport;
  }

  async function sendVerificationCode({ to, purpose, code, expiresMinutes = 10 }) {
    const meta = PURPOSE_COPY[purpose] || PURPOSE_COPY.register;
    const text = [
      '您好，',
      '',
      `您正在内容运营工作台进行「${meta.action}」验证，本次一次性验证码为：`,
      '',
      `    ${code}`,
      '',
      `该验证码 ${expiresMinutes} 分钟内有效，仅限本人使用，请勿转发或泄露给他人。`,
      '如非本人操作，请直接忽略此邮件。',
    ].join('\n');

    if (mailMode === 'console') {
      const record = {
        to,
        purpose,
        subject: meta.subject,
        code,
        expiresMinutes,
        createdAt: new Date().toISOString(),
      };
      onDevMail?.(record);
      return { delivered: true, mode: 'console' };
    }

    const fromName = sanitizeHeaderValue(smtp?.fromName, '内容运营工作台');
    const fromAddr = String(smtp?.user || '').trim();
    if (!smtp?.host || !fromAddr || !smtp?.pass) {
      throw new InputError('邮箱发信配置不完整，无法发送验证码，请联系管理员检查 SMTP 设置。', 500);
    }

    try {
      const transport = getTransport();
      await transport.sendMail({
        from: `"${fromName}" <${fromAddr}>`,
        to,
        subject: meta.subject,
        text,
      });
      return { delivered: true, mode: 'smtp' };
    } catch (error) {
      throw new InputError(classifySmtpError(error), 502);
    }
  }

  async function verifyConnection() {
    if (mailMode === 'console') {
      return { ok: true, mode: 'console' };
    }
    const fromAddr = String(smtp?.user || '').trim();
    if (!smtp?.host || !fromAddr || !smtp?.pass) {
      throw new InputError('邮箱发信配置不完整，请先填写 SMTP_HOST、SMTP_USER 与授权码 SMTP_PASS。', 500);
    }
    try {
      const transport = getTransport();
      await transport.verify();
      return { ok: true, mode: 'smtp', host: smtp.host, port: smtp.port, user: fromAddr };
    } catch (error) {
      throw new InputError(classifySmtpError(error), 502);
    }
  }

  function close() {
    if (cachedTransport?.close) {
      try { cachedTransport.close(); } catch { /* ignore */ }
    }
    cachedTransport = null;
  }

  return { sendVerificationCode, verifyConnection, close };
}
