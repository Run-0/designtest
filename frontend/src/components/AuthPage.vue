<template>
  <div id="auth-page" class="auth-shell">
    <div class="auth-card" role="region" aria-labelledby="auth-page-title">
      <header class="auth-header">
        <h1 id="auth-page-title" class="auth-title">内容运营工作台</h1>
        <p class="auth-subtitle">一人公司 AI 效率实验空间 · 账号隔离 · 自带模型密钥（BYOK）</p>
      </header>

      <n-tabs
        v-model:value="activeTab"
        type="segment"
        animated
        size="medium"
        @update:value="onTabSwitch"
      >
        <n-tab-pane name="login" tab="登录">
          <form id="auth-login-form" class="auth-form" @submit.prevent="submitLogin">
            <div>
              <label for="login-email-input" class="auth-label">邮箱地址</label>
              <n-input
                v-model:value="loginForm.email"
                type="text"
                placeholder="name@example.com"
                :input-props="{ id: 'login-email-input', type: 'email', required: true, autocomplete: 'email', maxlength: 254 }"
                :disabled="submitting"
              />
            </div>

            <div>
              <label for="login-password-input" class="auth-label">登录密码</label>
              <n-input
                v-model:value="loginForm.password"
                type="password"
                show-password-on="click"
                placeholder="请输入密码"
                :input-props="{ id: 'login-password-input', required: true, autocomplete: 'current-password', maxlength: 128 }"
                :disabled="submitting"
              />
            </div>

            <p v-if="errorMessage" id="auth-error-message" class="form-error" role="alert">{{ errorMessage }}</p>
            <p v-if="infoMessage" id="auth-info-message" class="auth-info" role="status">{{ infoMessage }}</p>

            <n-button id="auth-login-submit" attr-type="submit" type="primary" block :loading="submitting" :disabled="submitting">
              登录并进入工作台
            </n-button>
          </form>
        </n-tab-pane>

        <n-tab-pane name="register" tab="邮箱注册">
          <form id="auth-register-form" class="auth-form" @submit.prevent="submitRegister">
            <div>
              <label for="reg-email-input" class="auth-label">邮箱地址</label>
              <n-input
                v-model:value="regForm.email"
                type="text"
                placeholder="用于接收验证码和找回密码"
                :input-props="{ id: 'reg-email-input', type: 'email', required: true, autocomplete: 'email', maxlength: 254 }"
                :disabled="submitting"
              />
            </div>

            <div>
              <label for="reg-code-input" class="auth-label">6 位邮箱验证码</label>
              <div class="auth-code-row">
                <n-input
                  v-model:value="regForm.code"
                  placeholder="6 位数字"
                  :input-props="{ id: 'reg-code-input', required: true, maxlength: 6, inputmode: 'numeric' }"
                  :disabled="submitting"
                />
                <n-button
                  id="reg-send-code-btn"
                  secondary
                  :disabled="submitting || cooldown > 0"
                  @click="requestCode(regForm.email, 'register')"
                >
                  {{ cooldown > 0 ? `${cooldown}s 后重发` : '发送验证码' }}
                </n-button>
              </div>
            </div>

            <div>
              <label for="reg-name-input" class="auth-label">创作者昵称（选填）</label>
              <n-input
                v-model:value="regForm.displayName"
                placeholder="默认取邮箱前缀"
                :input-props="{ id: 'reg-name-input', maxlength: 40 }"
                :disabled="submitting"
              />
            </div>

            <div>
              <label for="reg-password-input" class="auth-label">设置密码（至少 8 位）</label>
              <n-input
                v-model:value="regForm.password"
                type="password"
                show-password-on="click"
                placeholder="至少 8 位字符"
                :input-props="{ id: 'reg-password-input', required: true, autocomplete: 'new-password', maxlength: 128 }"
                :disabled="submitting"
              />
            </div>

            <div>
              <label for="reg-confirm-input" class="auth-label">确认密码</label>
              <n-input
                v-model:value="regForm.confirmPassword"
                type="password"
                show-password-on="click"
                placeholder="再次输入密码"
                :input-props="{ id: 'reg-confirm-input', required: true, autocomplete: 'new-password', maxlength: 128 }"
                :disabled="submitting"
              />
            </div>

            <p v-if="wb.auth.mailMode === 'console'" class="muted-label" style="margin:0;">
              提示：当前服务端处于开发调试邮局模式（MAIL_MODE=console），验证码请查看服务端控制台输出。
            </p>
            <p v-if="errorMessage" id="auth-error-message" class="form-error" role="alert">{{ errorMessage }}</p>
            <p v-if="infoMessage" id="auth-info-message" class="auth-info" role="status">{{ infoMessage }}</p>

            <n-button id="auth-register-submit" attr-type="submit" type="primary" block :loading="submitting" :disabled="submitting">
              完成注册并进入工作台
            </n-button>
          </form>
        </n-tab-pane>

        <n-tab-pane name="reset" tab="忘记密码">
          <form id="auth-reset-form" class="auth-form" @submit.prevent="submitReset">
            <div>
              <label for="reset-email-input" class="auth-label">注册邮箱</label>
              <n-input
                v-model:value="resetForm.email"
                type="text"
                placeholder="填写你注册时使用的邮箱"
                :input-props="{ id: 'reset-email-input', type: 'email', required: true, autocomplete: 'email', maxlength: 254 }"
                :disabled="submitting"
              />
            </div>

            <div>
              <label for="reset-code-input" class="auth-label">6 位邮箱验证码</label>
              <div class="auth-code-row">
                <n-input
                  v-model:value="resetForm.code"
                  placeholder="6 位数字"
                  :input-props="{ id: 'reset-code-input', required: true, maxlength: 6, inputmode: 'numeric' }"
                  :disabled="submitting"
                />
                <n-button
                  id="reset-send-code-btn"
                  secondary
                  :disabled="submitting || cooldown > 0"
                  @click="requestCode(resetForm.email, 'reset_password')"
                >
                  {{ cooldown > 0 ? `${cooldown}s 后重发` : '发送验证码' }}
                </n-button>
              </div>
            </div>

            <div>
              <label for="reset-password-input" class="auth-label">新密码（至少 8 位）</label>
              <n-input
                v-model:value="resetForm.newPassword"
                type="password"
                show-password-on="click"
                placeholder="重置后旧设备将全部自动退出"
                :input-props="{ id: 'reset-password-input', required: true, autocomplete: 'new-password', maxlength: 128 }"
                :disabled="submitting"
              />
            </div>

            <div>
              <label for="reset-confirm-input" class="auth-label">确认新密码</label>
              <n-input
                v-model:value="resetForm.confirmPassword"
                type="password"
                show-password-on="click"
                placeholder="再次输入新密码"
                :input-props="{ id: 'reset-confirm-input', required: true, autocomplete: 'new-password', maxlength: 128 }"
                :disabled="submitting"
              />
            </div>

            <p v-if="errorMessage" id="auth-error-message" class="form-error" role="alert">{{ errorMessage }}</p>
            <p v-if="infoMessage" id="auth-info-message" class="auth-info" role="status">{{ infoMessage }}</p>

            <n-button id="auth-reset-submit" attr-type="submit" type="primary" block :loading="submitting" :disabled="submitting">
              确认重置密码
            </n-button>
          </form>
        </n-tab-pane>
      </n-tabs>
    </div>
  </div>
</template>

<script setup>
import { reactive, ref, onBeforeUnmount } from 'vue';
import { NTabs, NTabPane, NInput, NButton } from 'naive-ui';

const props = defineProps({
  wb: { type: Object, required: true },
});

const activeTab = ref('login');
const submitting = ref(false);
const errorMessage = ref('');
const infoMessage = ref('');
const cooldown = ref(0);
let cooldownTimer = null;

const loginForm = reactive({ email: '', password: '' });
const regForm = reactive({ email: '', code: '', displayName: '', password: '', confirmPassword: '' });
const resetForm = reactive({ email: '', code: '', newPassword: '', confirmPassword: '' });

onBeforeUnmount(() => {
  window.clearInterval(cooldownTimer);
});

function startCooldown(seconds = 60) {
  window.clearInterval(cooldownTimer);
  cooldown.value = seconds;
  cooldownTimer = window.setInterval(() => {
    if (cooldown.value <= 1) {
      cooldown.value = 0;
      window.clearInterval(cooldownTimer);
    } else {
      cooldown.value -= 1;
    }
  }, 1000);
}

function onTabSwitch() {
  errorMessage.value = '';
  infoMessage.value = '';
}

async function runAuth(task) {
  if (submitting.value) return;
  submitting.value = true;
  errorMessage.value = '';
  infoMessage.value = '';
  try {
    await task();
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败，请稍后重试。';
  } finally {
    submitting.value = false;
  }
}

function requestCode(email, purpose) {
  runAuth(async () => {
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail) throw new Error('请先填写邮箱地址。');
    const res = await props.wb.sendAuthCode({ email: cleanEmail, purpose });
    infoMessage.value = res?.message || '验证码已发送，请注意查收邮箱。';
    startCooldown(60);
  });
}

function submitLogin() {
  runAuth(async () => {
    await props.wb.loginAccount({
      email: loginForm.email.trim(),
      password: loginForm.password,
    });
  });
}

function submitRegister() {
  runAuth(async () => {
    if (regForm.password.length < 8) throw new Error('密码长度至少需要 8 个字符。');
    if (regForm.password !== regForm.confirmPassword) throw new Error('两次输入的密码不一致。');
    await props.wb.registerAccount({
      email: regForm.email.trim(),
      code: regForm.code.trim(),
      password: regForm.password,
      displayName: regForm.displayName.trim(),
    });
  });
}

function submitReset() {
  runAuth(async () => {
    if (resetForm.newPassword.length < 8) throw new Error('新密码长度至少需要 8 个字符。');
    if (resetForm.newPassword !== resetForm.confirmPassword) throw new Error('两次输入的新密码不一致。');
    const res = await props.wb.resetPasswordAccount({
      email: resetForm.email.trim(),
      code: resetForm.code.trim(),
      newPassword: resetForm.newPassword,
    });
    loginForm.email = resetForm.email.trim();
    loginForm.password = '';
    resetForm.code = '';
    resetForm.newPassword = '';
    resetForm.confirmPassword = '';
    activeTab.value = 'login';
    infoMessage.value = res?.message || '密码已重置，请使用新密码登录。';
  });
}
</script>

<style scoped>
.auth-shell {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  background: var(--bg-canvas);
}

.auth-card {
  width: min(440px, 100%);
  background: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  border-radius: 18px;
  box-shadow: var(--shadow-float);
  padding: 28px 26px 24px;
}

.auth-header {
  margin-bottom: 18px;
}

.auth-title {
  margin: 0 0 6px;
  font-size: 20px;
  font-weight: 700;
  color: var(--text-primary);
}

.auth-subtitle {
  margin: 0;
  font-size: 13px;
  color: var(--text-muted);
}

.auth-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 14px;
}

.auth-label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
  margin-bottom: 6px;
}

.auth-code-row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.auth-info {
  margin: 0;
  font-size: 12.5px;
  color: var(--ok-text);
  background: var(--ok-bg);
  border-radius: 8px;
  padding: 8px 10px;
}
</style>
