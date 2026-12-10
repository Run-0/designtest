<template>
          <div id="settings-pane-profile">
            <form id="modal-profile-form" style="display:flex;flex-direction:column;gap:14px;" @submit.prevent="submitProfile">
              <div class="form-two-col">
                <n-form-item label="工作空间名称" :show-feedback="false">
                  <n-input v-model:value="profileForm.name" :input-props="{ name: 'name', required: true, maxlength: 80 }" :disabled="wb.busy.value" />
                </n-form-item>
                <n-form-item label="内容平台" :show-feedback="false">
                  <n-input v-model:value="profileForm.platform" :input-props="{ name: 'platform', required: true, maxlength: 100 }" :disabled="wb.busy.value" />
                </n-form-item>
                <n-form-item label="目标受众" :show-feedback="false">
                  <n-input v-model:value="profileForm.audience" :input-props="{ name: 'audience', required: true, maxlength: 300 }" :disabled="wb.busy.value" />
                </n-form-item>
                <n-form-item label="表达语气" :show-feedback="false">
                  <n-input v-model:value="profileForm.tone" :input-props="{ name: 'tone', required: true, maxlength: 300 }" :disabled="wb.busy.value" />
                </n-form-item>
                <n-form-item class="span-2" label="内容定位" :show-feedback="false">
                  <n-input v-model:value="profileForm.positioning" type="textarea" :rows="2" :input-props="{ name: 'positioning', required: true, maxlength: 600 }" :disabled="wb.busy.value" />
                </n-form-item>
                <n-form-item label="每周可用小时数" :show-feedback="false">
                  <n-input-number v-model:value="profileForm.weeklyHours" :min="1" :max="40" :step="1" style="width:100%" :disabled="wb.busy.value" />
                </n-form-item>
                <n-form-item label="当前目标" :show-feedback="false">
                  <n-input v-model:value="profileForm.goal" :input-props="{ name: 'goal', required: true, maxlength: 600 }" :disabled="wb.busy.value" />
                </n-form-item>
              </div>
              <p v-if="profileError" id="modal-profile-error" class="form-error" role="alert">{{ profileError }}</p>
              <div>
                <n-button attr-type="submit" type="primary" :loading="wb.busy.value" :disabled="wb.busy.value">
                  保存人设底稿
                </n-button>
              </div>
            </form>

            <div id="settings-playbook-section" class="ios-inset-panel" style="margin-top:18px;gap:10px;">
              <div class="ios-header-row">
                <strong style="font-size:14px;">账号运营经验卡（Playbook）</strong>
                <n-tag id="playbook-count-tag" size="small" round :bordered="false">
                  已启用 {{ enabledPlaybookCount }}/10 · 共 {{ playbookList.length }}/20
                </n-tag>
              </div>
              <p class="muted-label" style="margin:0;">
                来自「AI 诊断」采纳或手动记下的实战规律，会自动用于「待写选题」「评估新想法」和「AI 起草」（只调标题、开头与互动引导，不会改写资料事实）。
              </p>

              <form id="add-playbook-form" style="display:flex;flex-direction:column;gap:8px;" @submit.prevent="submitNewPlaybook">
                <div class="form-two-col">
                  <n-input
                    v-model:value="newPlaybook.rule"
                    size="small"
                    placeholder="经验规则（如：标题直接点明易错点+题型，≤120字）"
                    :input-props="{ id: 'new-playbook-rule', maxlength: 120 }"
                    :disabled="wb.busy.value"
                  />
                  <n-input
                    v-model:value="newPlaybook.evidence"
                    size="small"
                    placeholder="依据或备注（选填，≤160字）"
                    :input-props="{ id: 'new-playbook-evidence', maxlength: 160 }"
                    :disabled="wb.busy.value"
                  />
                </div>
                <div>
                  <n-button id="add-playbook-btn" attr-type="submit" size="small" secondary :disabled="wb.busy.value || !newPlaybook.rule.trim()">
                    + 添加经验卡
                  </n-button>
                </div>
              </form>

              <p v-if="playbookError" id="playbook-error" class="form-error" role="alert" style="margin:0;">{{ playbookError }}</p>

              <div id="settings-playbook-list" class="ios-list" style="margin-top:4px;">
                <p v-if="!playbookList.length" class="muted-label" style="margin:4px 0;">
                  暂无经验卡，可在「AI 诊断」里点采纳，或直接在上方手动添加。
                </p>
                <div v-for="entry in playbookList" :key="entry.id" class="ios-row-col playbook-item-row" style="gap:8px;padding:10px 12px;">
                  <div class="ios-header-row" style="gap:8px;">
                    <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
                      <n-switch
                        :value="entry.enabled"
                        size="small"
                        :disabled="wb.busy.value"
                        @update:value="val => togglePlaybookEnabled(entry, val)"
                      />
                      <span :style="{ fontWeight: 500, fontSize: '13.5px', color: entry.enabled ? '#1d1d1f' : '#8e8e93' }">
                        {{ entry.rule }}
                      </span>
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                      <n-button size="tiny" quaternary :disabled="wb.busy.value" @click="startEditPlaybook(entry)">修改</n-button>
                      <n-button size="tiny" quaternary type="error" :disabled="wb.busy.value" @click="removePlaybook(entry)">删除</n-button>
                    </div>
                  </div>
                  <p v-if="entry.evidence" class="muted-label" style="margin:0;font-size:12px;">依据：{{ entry.evidence }}</p>
                  <form v-if="editingPlaybookId === entry.id" style="display:flex;flex-direction:column;gap:6px;margin-top:4px;" @submit.prevent="saveEditPlaybook(entry)">
                    <n-input v-model:value="editingPlaybookDraft.rule" size="small" :input-props="{ maxlength: 120 }" :disabled="wb.busy.value" />
                    <n-input v-model:value="editingPlaybookDraft.evidence" size="small" placeholder="依据说明（选填）" :input-props="{ maxlength: 160 }" :disabled="wb.busy.value" />
                    <div style="display:flex;gap:6px;">
                      <n-button attr-type="submit" size="tiny" type="primary" :disabled="wb.busy.value">保存修改</n-button>
                      <n-button size="tiny" quaternary :disabled="wb.busy.value" @click="editingPlaybookId = ''">取消</n-button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          </div>
</template>

<script setup>
import { reactive, ref, computed, watch } from 'vue';
import { NButton, NTag, NFormItem, NInput, NInputNumber } from 'naive-ui';

const props = defineProps({
  wb: { type: Object, required: true },
});

const playbookList = computed(() => Array.isArray(props.wb.state.value?.playbook) ? props.wb.state.value.playbook : []);
const enabledPlaybookCount = computed(() => playbookList.value.filter(p => p.enabled).length);
const newPlaybook = reactive({ rule: '', evidence: '' });
const playbookError = ref('');
const editingPlaybookId = ref('');
const editingPlaybookDraft = reactive({ rule: '', evidence: '' });

const profileForm = reactive({
  name: '',
  platform: '',
  audience: '',
  tone: '',
  positioning: '',
  weeklyHours: 3,
  goal: '',
});
const profileBaseline = ref('');
const profileError = ref('');

function syncProfileFromState() {
  const p = props.wb.state.value?.profile;
  if (!p) return;
  profileForm.name = p.name || '';
  profileForm.platform = p.platform || '';
  profileForm.audience = p.audience || '';
  profileForm.tone = p.tone || '';
  profileForm.positioning = p.positioning || '';
  profileForm.weeklyHours = Number(p.weeklyHours) || 3;
  profileForm.goal = p.goal || '';
  profileBaseline.value = JSON.stringify(profileForm);
  props.wb.profileDirty.value = false;
}

watch(() => props.wb.settingsOpen.value, open => {
  if (open) {
    syncProfileFromState();
    profileError.value = '';
    playbookError.value = '';
    editingPlaybookId.value = '';
  }
});

watch(() => props.wb.state.value?.profile, () => {
  if (!props.wb.profileDirty.value) syncProfileFromState();
});

watch(profileForm, () => {
  props.wb.profileDirty.value = Boolean(profileBaseline.value) && JSON.stringify(profileForm) !== profileBaseline.value;
}, { deep: true });

function submitProfile() {
  props.wb.runAction(profileError, async () => {
    const hours = Number(profileForm.weeklyHours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 40) {
      throw new Error('每周可用小时数应为 1 到 40 的整数。');
    }
    await props.wb.writeState('/api/profile', 'POST', {
      name: profileForm.name.trim(),
      platform: profileForm.platform.trim(),
      audience: profileForm.audience.trim(),
      tone: profileForm.tone.trim(),
      positioning: profileForm.positioning.trim(),
      weeklyHours: hours,
      goal: profileForm.goal.trim(),
    });
    syncProfileFromState();
    props.wb.showToast('人设底稿已保存');
  });
}

function submitNewPlaybook() {
  const rule = newPlaybook.rule.trim();
  if (!rule) return;
  props.wb.runAction(playbookError, async () => {
    await props.wb.writeState('/api/playbook', 'POST', {
      rule,
      evidence: newPlaybook.evidence.trim(),
    });
    newPlaybook.rule = '';
    newPlaybook.evidence = '';
    props.wb.showToast('已添加账号运营经验卡');
  });
}

function togglePlaybookEnabled(entry, nextEnabled) {
  props.wb.runAction(playbookError, async () => {
    await props.wb.writeState(`/api/playbook/${encodeURIComponent(entry.id)}`, 'PATCH', {
      enabled: Boolean(nextEnabled),
    });
    props.wb.showToast(nextEnabled ? '已启用该经验卡' : '已停用该经验卡');
  });
}

function startEditPlaybook(entry) {
  editingPlaybookId.value = entry.id;
  editingPlaybookDraft.rule = entry.rule || '';
  editingPlaybookDraft.evidence = entry.evidence || '';
  playbookError.value = '';
}

function saveEditPlaybook(entry) {
  props.wb.runAction(playbookError, async () => {
    await props.wb.writeState(`/api/playbook/${encodeURIComponent(entry.id)}`, 'PATCH', {
      rule: editingPlaybookDraft.rule.trim(),
      evidence: editingPlaybookDraft.evidence.trim(),
    });
    editingPlaybookId.value = '';
    props.wb.showToast('经验卡已更新');
  });
}

function removePlaybook(entry) {
  props.wb.runAction(playbookError, async () => {
    await props.wb.writeState(`/api/playbook/${encodeURIComponent(entry.id)}`, 'DELETE', {});
    if (editingPlaybookId.value === entry.id) editingPlaybookId.value = '';
    props.wb.showToast('已删除经验卡');
  });
}
</script>
