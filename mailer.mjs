import nodemailer from 'nodemailer';
import { InputError } from './domain.mjs';

const PURPOSE_COPY = {
  register: {
    subject: '【内容运营工作台】邮箱注册验证码',
    action: '注册账号',
  },
  reset_password: {
    subject: '【内容运营工作台】重置密码验证码',
    action: '重置登录密码',
  },
};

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
      `你正在尝试${meta.action}，本次一次性验证码为：`,
      '',
      `    ${code}`,
      '',
      `验证码 ${expiresMinutes} 分钟内有效，请勿转发或泄露给他人。`,
      '如非本人操作，请忽略此邮件。',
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
    } catch {
      throw new InputError('验证码邮件发送失败，请检查收件邮箱是否正确，或核对发信邮箱授权码与 465 SSL 配置。', 502);
    }
  }

  function close() {
    if (cachedTransport?.close) {
      try { cachedTransport.close(); } catch { /* ignore */ }
    }
    cachedTransport = null;
  }

  return { sendVerificationCode, close };
}
