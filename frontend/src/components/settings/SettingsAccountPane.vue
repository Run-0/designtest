<template>
          <div id="settings-pane-account" style="display:flex;flex-direction:column;gap:14px;">
            <div class="ios-inset-panel" style="gap:8px;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong id="account-display-name" style="font-size:15px;">
                  {{ isMultiTenant ? (wb.auth.user?.displayName || wb.auth.user?.email || '创作者') : (wb.state.value?.profile?.name || '独立创作者') }}
                </strong>
                <n-tag v-if="isMultiTenant" id="account-role-tag" size="small" :type="wb.auth.user?.role === 'admin' ? 'warning' : 'default'" :bordered="false">
                  {{ wb.auth.user?.role === 'admin' ? '管理员（含继承资产）' : '创作者' }}
                </n-tag>
              </div>
              <span id="account-display-role" class="muted-label">
                {{ isMultiTenant ? `当前登录邮箱：${wb.auth.user?.email || ''} · 数据与模型密钥按个人账号强隔离` : '本地单机模式 · 支持本地数据库与 JSON 备份' }}
              </span>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
                <n-button id="download-backup-btn" size="small" secondary :disabled="wb.busy.value" @click="triggerBackupDownload">
                  下载个人备份 (.json)
                </n-button>
                <n-button id="restore-backup-btn" size="small" secondary :disabled="wb.busy.value" @click="openBackupFilePicker">
                  从备份恢复 (.json)
                </n-button>
                <input
                  id="restore-backup-input"
                  ref="backupFileInputRef"
                  type="file"
                  accept=".json,application/json"
                  style="display:none;"
                  @change="onBackupFileSelected"
                />
                <n-button v-if="isMultiTenant" id="logout-btn" size="small" secondary :disabled="wb.busy.value" @click="wb.logoutAccount(false)">
                  退出登录
                </n-button>
                <n-button v-if="isMultiTenant" id="logout-all-btn" size="small" quaternary type="error" :disabled="wb.busy.value" @click="confirmLogoutAll">
                  退出所有设备
                </n-button>
              </div>
              <p v-if="backupError" id="restore-backup-error" class="form-error" role="alert" style="margin-top:6px;">{{ backupError }}</p>
            </div>

            <form v-if="isMultiTenant" id="change-password-form" class="ios-inset-panel" style="gap:12px;" @submit.prevent="submitPasswordChange">
              <strong style="font-size:14px;">修改登录密码</strong>
              <div class="form-two-col">
                <n-form-item label="当前密码" :show-feedback="false" class="span-2">
                  <n-input
                    v-model:value="passwordForm.currentPassword"
                    type="password"
                    show-password-on="click"
                    placeholder="填写当前使用的密码"
                    :input-props="{ id: 'current-password-input', autocomplete: 'current-password', maxlength: 128 }"
                    :disabled="wb.busy.value"
                  />
                </n-form-item>
                <n-form-item label="新密码（至少 8 位）" :show-feedback="false">
                  <n-input
                    v-model:value="passwordForm.newPassword"
                    type="password"
                    show-password-on="click"
                    placeholder="至少 8 位字符"
                    :input-props="{ id: 'new-password-input', autocomplete: 'new-password', maxlength: 128 }"
                    :disabled="wb.busy.value"
                  />
                </n-form-item>
                <n-form-item label="确认新密码" :show-feedback="false">
                  <n-input
                    v-model:value="passwordForm.confirmPassword"
                    type="password"
                    show-password-on="click"
                    placeholder="再次输入新密码"
                    :input-props="{ id: 'confirm-password-input', autocomplete: 'new-password', maxlength: 128 }"
                    :disabled="wb.busy.value"
                  />
                </n-form-item>
              </div>
              <p v-if="passwordError" id="password-change-error" class="form-error" role="alert">{{ passwordError }}</p>
              <div>
                <n-button id="submit-change-password-btn" attr-type="submit" size="small" type="primary" :loading="wb.busy.value" :disabled="wb.busy.value">
                  更新密码并踢出其他设备
                </n-button>
              </div>
            </form>
          </div>
</template>

<script setup>
import { reactive, ref, computed, watch } from 'vue';
import { NButton, NTag, NFormItem, NInput } from 'naive-ui';

const props = defineProps({
  wb: { type: Object, required: true },
});

const isMultiTenant = computed(() => props.wb.auth?.mode === 'multi_tenant');

const passwordForm = reactive({
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
});
const passwordError = ref('');
const backupFileInputRef = ref(null);
const backupError = ref('');

watch(() => props.wb.settingsOpen.value, open => {
  if (open) {
    passwordError.value = '';
    passwordForm.currentPassword = '';
    passwordForm.newPassword = '';
    passwordForm.confirmPassword = '';
    backupError.value = '';
  }
});

function triggerBackupDownload() {
  backupError.value = '';
  props.wb.runAction(backupError, async () => {
    await props.wb.downloadWorkspaceBackup();
  });
}

function openBackupFilePicker() {
  backupError.value = '';
  if (backupFileInputRef.value) {
    backupFileInputRef.value.value = '';
    backupFileInputRef.value.click();
  }
}

async function onBackupFileSelected(event) {
  const file = event?.target?.files?.[0];
  if (!file) return;
  backupError.value = '';
  if (file.size > 12 * 1024 * 1024) {
    backupError.value = '备份文件不能超过 12 MB。';
    return;
  }
  let parsed;
  try {
    const raw = await file.text();
    parsed = JSON.parse(raw);
  } catch {
    backupError.value = '所选文件不是有效的 JSON 备份文件。';
    return;
  }
  const sourceCount = Array.isArray(parsed?.sources) ? parsed.sources.length : 0;
  const itemCount = Array.isArray(parsed?.items) ? parsed.items.length : 0;
  if (!parsed || parsed.schemaVersion !== 1 || !parsed.profile || !Array.isArray(parsed.sources) || !Array.isArray(parsed.items)) {
    backupError.value = '备份文件缺少必要字段，请确认是由本工作台导出的 .json 文件。';
    return;
  }
  const ok = await props.wb.confirmAction({
    title: '确认从备份恢复工作区？',
    content: `即将导入「${file.name}」（含 ${sourceCount} 份资料、${itemCount} 条内容）并替换当前工作区内容。恢复前系统会自动把当前数据库额外保存一份 .bak 备份，确定继续吗？`,
    positiveText: '确认恢复',
    type: 'warning',
  });
  if (!ok) return;
  await props.wb.runAction(backupError, async () => {
    await props.wb.restoreWorkspaceBackup(parsed);
  });
}

async function confirmLogoutAll() {
  const ok = await props.wb.confirmAction({
    title: '退出所有设备？',
    content: '确认注销并吊销当前账号在所有浏览器和设备上的历史会话吗？下次登录需要重新验证密码。',
    positiveText: '全部退出',
    type: 'warning',
  });
  if (!ok) return;
  await props.wb.logoutAccount(true);
}

function submitPasswordChange() {
  props.wb.runAction(passwordError, async () => {
    if (!passwordForm.currentPassword) throw new Error('请填写当前密码。');
    if (passwordForm.newPassword.length < 8) throw new Error('新密码长度至少需要 8 个字符。');
    if (passwordForm.newPassword !== passwordForm.confirmPassword) throw new Error('两次输入的新密码不一致。');
    await props.wb.changePasswordAccount({
      currentPassword: passwordForm.currentPassword,
      newPassword: passwordForm.newPassword,
    });
    passwordForm.currentPassword = '';
    passwordForm.newPassword = '';
    passwordForm.confirmPassword = '';
  });
}
</script>
