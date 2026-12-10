<template>
  <n-modal
    v-model:show="wb.settingsOpen.value"
    :mask-closable="true"
    :close-on-esc="true"
    transform-origin="center"
  >
    <div id="settings-modal" class="settings-modal-card" role="dialog" aria-modal="true" aria-labelledby="settings-modal-title">
      <div class="settings-modal-header">
        <h2 id="settings-modal-title" style="font-size:17px;font-weight:650;">设置</h2>
        <n-button id="close-settings-modal" quaternary size="small" aria-label="关闭设置" @click="wb.closeSettings()">
          关闭
        </n-button>
      </div>

      <div class="settings-modal-shell">
        <aside class="settings-modal-nav" aria-label="设置导航">
          <button
            id="settings-tab-profile"
            type="button"
            class="settings-nav-btn"
            :class="{ active: activeTab === 'profile' }"
            @click="switchTab('profile')"
          >
            <span>账号人设底稿</span>
          </button>
          <button
            id="settings-tab-ai"
            type="button"
            class="settings-nav-btn"
            :class="{ active: activeTab === 'ai' }"
            @click="switchTab('ai')"
          >
            <span>AI 模型与连接</span>
          </button>
          <button
            id="settings-tab-logs"
            type="button"
            class="settings-nav-btn"
            :class="{ active: activeTab === 'logs' }"
            @click="switchTab('logs')"
          >
            <span>AI 运行记录</span>
          </button>
          <button
            id="settings-tab-archived"
            type="button"
            class="settings-nav-btn"
            :class="{ active: activeTab === 'archived' }"
            @click="switchTab('archived')"
          >
            <span>归档管理</span>
            <n-tag id="archived-tasks-badge" size="small" round :bordered="false">{{ archivedItems.length }}</n-tag>
          </button>
          <button
            id="settings-tab-account"
            type="button"
            class="settings-nav-btn"
            :class="{ active: activeTab === 'account' }"
            @click="switchTab('account')"
          >
            <span>{{ isMultiTenant ? '账号与安全' : '工作区与备份' }}</span>
          </button>
        </aside>

        <div class="settings-modal-content">
          <!-- 1. 人设底稿 -->
          <div v-show="activeTab === 'profile'" id="settings-pane-profile">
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

          <!-- 2. AI 模型与连接 -->
          <div v-show="activeTab === 'ai'" id="settings-pane-ai" style="display:flex;flex-direction:column;gap:16px;">
            <div class="ios-inset-panel" style="gap:8px;">
              <div class="ios-header-row">
                <strong id="connection-message" style="font-size:14px;">{{ headerStatusText }}</strong>
                <n-button id="refresh-ai-status" size="small" secondary :disabled="wb.busy.value || Boolean(wb.aiConnection.loading)" @click="refreshAllAi">
                  刷新状态
                </n-button>
              </div>
              <p v-if="wb.remoteBalanceText.value" id="connection-remote-balance" class="muted-label">{{ wb.remoteBalanceText.value }}</p>
              <p id="connection-budget" class="muted-label">{{ budgetLine }}</p>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;padding-top:10px;border-top:1px solid rgba(0,0,0,0.06);">
                <span style="font-size:12.5px;color:#48484a;font-weight:500;">每日防刷上限（元）</span>
                <n-input-number
                  id="daily-limit-input"
                  v-model:value="dailyLimitInput"
                  :min="0.5"
                  :max="1000"
                  :step="1"
                  size="small"
                  :placeholder="dailyUnlimited ? '不限制' : '输入上限'"
                  :disabled="wb.busy.value || dailyUnlimited"
                  style="width:118px;"
                  @focus="onGuardInputFocus"
                  @blur="onGuardInputBlur"
                  @keydown.enter.prevent="commitGuardInput()"
                />
                <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-size:12.5px;color:#48484a;">
                  <n-switch
                    id="daily-unlimited-switch"
                    v-model:value="dailyUnlimited"
                    size="small"
                    :disabled="wb.busy.value"
                    @update:value="onToggleUnlimited"
                  />
                  <span>不限制</span>
                </label>
                <n-button
                  v-show="!dailyUnlimited"
                  id="save-guard-btn"
                  size="small"
                  secondary
                  :disabled="wb.busy.value"
                  @click="saveGuard()"
                >
                  应用
                </n-button>
              </div>
              <p v-if="guardFeedback && !guardError" id="guard-feedback" style="font-size:12px;color:#18a058;margin:2px 0 0;">{{ guardFeedback }}</p>
              <p v-if="guardError" id="guard-error" class="form-error" role="alert">{{ guardError }}</p>
            </div>

            <form id="ai-key-form" style="display:flex;flex-direction:column;gap:14px;" @submit.prevent="submitProvider(true, false, 'save')">
              <div>
                <div class="ios-header-row" style="margin-bottom:6px;">
                  <label for="ai-provider-select" style="font-size:13.5px;font-weight:500;">供应商渠道</label>
                  <button
                    id="add-custom-provider-btn"
                    type="button"
                    class="inline-text-btn"
                    :disabled="wb.busy.value"
                    @click="addingCustom = !addingCustom"
                  >
                    {{ addingCustom ? '取消添加' : '+ 添加自定义渠道' }}
                  </button>
                </div>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <n-select
                    id="ai-provider-select"
                    v-model:value="selectedProviderId"
                    :options="cleanProviderOptions"
                    :disabled="wb.busy.value"
                    style="flex:1;min-width:200px;"
                    @update:value="onProviderChange"
                  />
                  <n-button
                    v-if="currentProvider.custom"
                    id="delete-custom-provider-btn"
                    size="small"
                    quaternary
                    type="error"
                    :disabled="wb.busy.value"
                    @click="removeCurrentProvider('delete')"
                  >
                    删除渠道
                  </n-button>
                </div>
              </div>

              <div v-if="addingCustom" id="new-custom-provider-panel" class="ios-inset-panel" style="gap:10px;">
                <strong style="font-size:13px;">新建自定义 OpenAI 兼容渠道</strong>
                <div class="form-two-col">
                  <n-input
                    v-model:value="customForm.name"
                    placeholder="渠道名称，如：我的中转站 / OpenRouter"
                    :input-props="{ id: 'custom-provider-name', maxlength: 40 }"
                    :disabled="wb.busy.value"
                  />
                  <n-input
                    v-model:value="customForm.baseUrl"
                    placeholder="接口地址，如：https://api.example.com/v1"
                    :input-props="{ id: 'custom-provider-url', maxlength: 250 }"
                    :disabled="wb.busy.value"
                  />
                </div>
                <div style="display:flex;justify-content:flex-end;gap:8px;">
                  <n-button size="small" quaternary @click="addingCustom = false">取消</n-button>
                  <n-button id="confirm-custom-provider-btn" size="small" type="primary" :disabled="wb.busy.value" @click="createCustomProvider">
                    创建并选中
                  </n-button>
                </div>
              </div>

              <div>
                <label for="ai-baseurl-input" style="display:block;font-size:13.5px;font-weight:500;margin-bottom:6px;">接口地址（Base URL）</label>
                <n-input
                  v-model:value="aiForm.baseUrl"
                  placeholder="https://api.deepseek.com"
                  :input-props="{ id: 'ai-baseurl-input', maxlength: 250 }"
                  :disabled="wb.busy.value"
                />
                <p class="muted-label" style="margin-top:4px;font-family:monospace;font-size:12px;">{{ normalizedUrlPreview }}</p>
              </div>

              <div>
                <div class="ios-header-row" style="margin-bottom:6px;">
                  <label for="ai-key-input" style="font-size:13.5px;font-weight:500;">API Key</label>
                  <button
                    v-if="currentProvider.hasKey && !currentProvider.noKeyNeeded"
                    id="clear-provider-key-btn"
                    type="button"
                    class="inline-text-btn"
                    :disabled="wb.busy.value"
                    @click="removeCurrentProvider('clearKey')"
                  >
                    清除此渠道密钥
                  </button>
                  <a
                    v-else-if="currentProvider.keyLink"
                    id="ai-key-link"
                    class="muted-link"
                    :href="currentProvider.keyLink"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    获取 {{ currentProvider.name }} API Key
                  </a>
                </div>
                <n-input
                  v-model:value="aiForm.apiKey"
                  :type="showApiKey ? 'text' : 'password'"
                  :placeholder="apiKeyPlaceholder"
                  :input-props="{ id: 'ai-key-input', maxlength: 250, autocomplete: 'new-password' }"
                  :disabled="wb.busy.value || Boolean(currentProvider.noKeyNeeded)"
                >
                  <template #suffix>
                    <button
                      v-if="!currentProvider.noKeyNeeded"
                      id="toggle-ai-key-visibility"
                      class="icon-btn"
                      type="button"
                      style="width:26px;height:26px;"
                      aria-label="显示或隐藏 API Key"
                      @click="showApiKey = !showApiKey"
                    >
                      <AppIcon :name="showApiKey ? 'eye-off' : 'eye'" />
                    </button>
                  </template>
                </n-input>
                <p class="muted-label" style="margin-top:4px;">{{ apiKeyHelperText }}</p>
              </div>

              <div>
                <div class="ios-header-row" style="margin-bottom:6px;">
                  <label for="model-visibility-trigger" style="font-size:13.5px;font-weight:500;">选择出现在工作区的模型</label>
                  <span style="font-size:12px;color:#636366;">{{ modelCountLabel }}</span>
                </div>
                <n-popover
                  v-model:show="modelPopoverOpen"
                  trigger="click"
                  placement="top-start"
                  :flip="true"
                  :width="440"
                  :show-arrow="false"
                  @update:show="onModelPopoverToggle"
                >
                  <template #trigger>
                    <button
                      id="model-visibility-trigger"
                      type="button"
                      class="model-picker-trigger"
                      :disabled="wb.busy.value"
                    >
                      <span class="model-picker-trigger-text">{{ modelTriggerSummary }}</span>
                      <span class="model-picker-caret" aria-hidden="true">▾</span>
                    </button>
                  </template>
                  <div id="model-visibility-panel" class="model-picker-panel">
                    <div class="model-picker-toolbar">
                      <n-input
                        v-if="catalogModelsDraft.length > 5"
                        v-model:value="modelSearchQuery"
                        size="small"
                        clearable
                        placeholder="搜索模型名称..."
                        :input-props="{ id: 'model-visibility-search' }"
                      />
                      <div class="model-picker-all-row">
                        <n-checkbox
                          id="model-select-all-checkbox"
                          :checked="allModelsChecked"
                          :indeterminate="someModelsChecked"
                          :disabled="!catalogModelsDraft.length"
                          @update:checked="toggleSelectAllModels"
                        >
                          全选
                        </n-checkbox>
                        <span class="muted-label" style="font-size:12px;">
                          已选 {{ checkedModelsList.length }} / {{ catalogModelsDraft.length }}
                        </span>
                      </div>
                    </div>

                    <div v-if="filteredCatalogModels.length" class="model-picker-list">
                      <div
                        v-for="modelId in filteredCatalogModels"
                        :key="modelId"
                        class="model-picker-item"
                      >
                        <n-checkbox
                          :checked="effectiveSelectedSet.has(modelId)"
                          style="flex:1;"
                          @update:checked="checked => toggleSingleModel(modelId, checked)"
                        >
                          <span class="model-picker-id">{{ modelId }}</span>
                        </n-checkbox>
                        <n-tag
                          v-if="isModelActiveInWorkspace(modelId)"
                          size="tiny"
                          type="info"
                          round
                          :bordered="false"
                        >
                          当前使用
                        </n-tag>
                        <n-tag
                          v-else-if="isNonChatModel(modelId)"
                          size="tiny"
                          :bordered="false"
                        >
                          非对话模型
                        </n-tag>
                      </div>
                    </div>
                    <p v-else class="muted-label" style="margin:8px 0;font-size:12.5px;">
                      {{ catalogModelsDraft.length ? '没有匹配的模型名称。' : '暂无拉取到的模型，可先点击「测试连通并同步模型」或在下方手动添加。' }}
                    </p>

                    <div class="model-picker-custom-add">
                      <n-input
                        v-model:value="customModelInput"
                        size="small"
                        placeholder="手动添加模型 ID，如 mimo-v2.6-flash"
                        :input-props="{ id: 'custom-model-add-input', maxlength: 120 }"
                        @keydown.enter.prevent="addCustomModelEntry"
                      />
                      <n-button
                        id="add-custom-model-btn"
                        size="small"
                        secondary
                        :disabled="!customModelInput.trim()"
                        @click="addCustomModelEntry"
                      >
                        添加
                      </n-button>
                    </div>
                  </div>
                </n-popover>
                <p class="muted-label" style="margin-top:4px;">
                  {{ modelSelectionHint || '打勾的模型才会出现在工作区下拉框；不想显示语音/冷门模型时可取消勾选。' }}
                </p>
              </div>

              <n-alert
                v-if="aiError"
                id="ai-key-feedback"
                type="error"
                role="alert"
                :title="aiFeedback?.title || '操作失败，未覆盖原有配置'"
                closable
                @close="clearAiFeedback"
              >
                {{ aiError }}
              </n-alert>
              <n-alert
                v-else-if="aiFeedback"
                id="ai-connect-feedback"
                :type="aiFeedback.type"
                :title="aiFeedback.title"
                closable
                @close="clearAiFeedback"
              >
                {{ aiFeedback.detail }}
              </n-alert>

              <div class="ios-header-row" style="justify-content:flex-end;gap:8px;flex-wrap:wrap;">
                <n-button id="cancel-ai-key-btn" quaternary @click="cancelAiKey">关闭</n-button>
                <n-button id="test-sync-provider-btn" secondary :loading="wb.busy.value && aiPendingAction === 'test'" :disabled="wb.busy.value" @click="testAndSyncProvider">
                  测试连通并同步模型
                </n-button>
                <n-button id="save-ai-key-btn" attr-type="submit" type="primary" :loading="wb.busy.value && aiPendingAction === 'save'" :disabled="wb.busy.value">
                  保存渠道设置
                </n-button>
              </div>
            </form>
          </div>

          <!-- 2.5 AI 运行记录 -->
          <div v-show="activeTab === 'logs'" id="settings-pane-logs" style="display:flex;flex-direction:column;gap:14px;">
            <div class="usage-summary-grid">
              <div class="usage-stat-card">
                <span class="usage-stat-label">今日估算消费</span>
                <strong id="logs-today-spent" class="usage-stat-value">{{ formatUsageCost(logsSummary?.todaySpentCny) }}</strong>
              </div>
              <div class="usage-stat-card">
                <span class="usage-stat-label">今日调用次数</span>
                <strong id="logs-today-attempts" class="usage-stat-value">{{ formatNumber(logsSummary?.todayAttempts || 0) }} 次</strong>
              </div>
              <div class="usage-stat-card">
                <span class="usage-stat-label">累计估算消费</span>
                <strong id="logs-total-spent" class="usage-stat-value">{{ formatUsageCost(logsSummary?.totalSpentCny) }}</strong>
              </div>
              <div class="usage-stat-card">
                <span class="usage-stat-label">累计 Token 消耗</span>
                <strong id="logs-total-tokens" class="usage-stat-value">{{ formatNumber(logsSummary?.totalTokens || 0) }}</strong>
              </div>
            </div>

            <div class="ios-header-row" style="gap:8px;flex-wrap:wrap;">
              <div class="logs-filter-group" role="group" aria-label="按状态筛选运行记录">
                <button
                  id="logs-filter-all"
                  type="button"
                  class="logs-filter-btn"
                  :class="{ active: wb.usageLogsFilter.value === 'all' }"
                  :disabled="wb.usageLogsLoading.value"
                  @click="wb.loadUsageLogs('all')"
                >
                  全部
                </button>
                <button
                  id="logs-filter-success"
                  type="button"
                  class="logs-filter-btn"
                  :class="{ active: wb.usageLogsFilter.value === 'success' }"
                  :disabled="wb.usageLogsLoading.value"
                  @click="wb.loadUsageLogs('success')"
                >
                  仅成功
                </button>
                <button
                  id="logs-filter-failed"
                  type="button"
                  class="logs-filter-btn"
                  :class="{ active: wb.usageLogsFilter.value === 'failed' }"
                  :disabled="wb.usageLogsLoading.value"
                  @click="wb.loadUsageLogs('failed')"
                >
                  仅失败
                </button>
              </div>
              <n-button
                id="refresh-ai-logs-btn"
                size="small"
                secondary
                :loading="wb.usageLogsLoading.value"
                @click="wb.loadUsageLogs(wb.usageLogsFilter.value)"
              >
                刷新记录
              </n-button>
            </div>

            <p class="muted-label" style="font-size:12px;line-height:1.5;">
              仅展示最近 50 条本机模型调用记录，不含任何 API Key。估算金额按公开参考费率换算，实际扣费以模型服务商账单为准；失败或中断的调用不计入每日防刷限额。
            </p>

            <n-alert v-if="wb.usageLogsError.value" type="error" :bordered="false">
              {{ wb.usageLogsError.value }}
            </n-alert>

            <div id="ai-usage-logs-list" class="usage-logs-list">
              <p v-if="wb.usageLogsLoading.value && !wb.usageLogs.value.length" class="muted-label" style="padding:12px 0;">
                正在加载运行记录…
              </p>
              <p v-else-if="!wb.usageLogs.value.length" class="muted-label" style="padding:12px 0;">
                暂无符合条件的 AI 调用记录。
              </p>
              <article v-for="log in wb.usageLogs.value" :key="log.id" class="usage-log-card">
                <div class="usage-log-head">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <n-tag size="small" round :type="logStatusTagType(log.status)" :bordered="false">
                      {{ logStatusLabel(log.status) }}
                    </n-tag>
                    <strong style="font-size:13.5px;color:#1d1d1f;">{{ log.taskLabel || 'AI 调用' }}</strong>
                    <span class="usage-log-model">{{ log.provider }} · {{ log.model }}</span>
                  </div>
                  <span class="muted-label" style="font-size:12px;">{{ formatDate(log.createdAt) }}</span>
                </div>

                <div class="usage-log-metrics">
                  <span>耗时：{{ formatDuration(log.durationMs) }}</span>
                  <span>Token：输入 {{ formatNumber(log.promptTokens) }} / 输出 {{ formatNumber(log.completionTokens) }}（共 {{ formatNumber(log.totalTokens) }}）</span>
                  <span>估算：{{ formatUsageCost(log.estimatedCny) }}</span>
                </div>

                <div v-if="log.errorMessage" class="usage-log-error">
                  失败原因：{{ log.errorMessage }}
                </div>

                <details v-if="log.responseShape && (log.responseShape.contentPreview || log.responseShape.finishReason)" class="usage-log-details">
                  <summary>查看脱敏响应摘要</summary>
                  <div class="usage-log-shape-meta">
                    <span v-if="log.responseShape.finishReason">结束状态：{{ log.responseShape.finishReason }}</span>
                    <span v-if="log.responseShape.toolCalls">工具调用：{{ log.responseShape.toolCalls }} 次</span>
                  </div>
                  <pre v-if="log.responseShape.contentPreview" class="usage-log-preview">{{ log.responseShape.contentPreview }}</pre>
                </details>
              </article>
            </div>
          </div>

          <!-- 3. 归档管理 -->
          <div v-show="activeTab === 'archived'" id="settings-pane-archived">
            <div id="archived-list" class="ios-list">
              <p v-if="!archivedItems.length" class="muted-label">暂无归档选题</p>
              <div v-for="item in archivedItems" :key="item.id" class="ios-row">
                <div class="ios-row-main">
                  <div class="ios-row-title">{{ item.title }}</div>
                  <div v-if="item.angle" class="ios-row-desc">{{ item.angle }}</div>
                </div>
                <div class="ios-row-meta">
                  <n-button size="small" secondary :disabled="wb.busy.value" @click="unarchiveItem(item)">恢复</n-button>
                  <n-button size="small" quaternary type="error" :disabled="wb.busy.value || item.status === 'published'" @click="deleteArchivedItem(item)">删除</n-button>
                </div>
              </div>
            </div>
          </div>

          <!-- 4. 账号、安全与备份 -->
          <div v-show="activeTab === 'account'" id="settings-pane-account" style="display:flex;flex-direction:column;gap:14px;">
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
        </div>
      </div>
    </div>
  </n-modal>
</template>

<script setup>
import { reactive, ref, computed, watch } from 'vue';
import { NModal, NButton, NTag, NFormItem, NInput, NInputNumber, NSelect, NSwitch, NAlert, NCheckbox, NPopover } from 'naive-ui';
import AppIcon from './AppIcon.vue';
import { PROVIDER_METAS } from '../theme.js';
import { formatDate, formatNumber } from '../composables/useWorkbench.js';

const props = defineProps({
  wb: { type: Object, required: true },
});

const isMultiTenant = computed(() => props.wb.auth?.mode === 'multi_tenant');
const activeTab = computed(() => props.wb.settingsTab.value);
const statusView = computed(() => props.wb.connectionView.value || { reason: '', usageSummary: null });
const logsSummary = computed(() => props.wb.usageLogsSummary.value || statusView.value.usageSummary || null);
const archivedItems = computed(() => (props.wb.state.value?.items || []).filter(i => i.archived));
const playbookList = computed(() => Array.isArray(props.wb.state.value?.playbook) ? props.wb.state.value.playbook : []);
const enabledPlaybookCount = computed(() => playbookList.value.filter(p => p.enabled).length);
const newPlaybook = reactive({ rule: '', evidence: '' });
const playbookError = ref('');
const editingPlaybookId = ref('');
const editingPlaybookDraft = reactive({ rule: '', evidence: '' });

const passwordForm = reactive({
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
});
const passwordError = ref('');
const backupFileInputRef = ref(null);
const backupError = ref('');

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

const selectedProviderId = ref('DeepSeek');
const aiForm = reactive({
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
});
const addingCustom = ref(false);
const customForm = reactive({ name: '', baseUrl: '' });
const showApiKey = ref(false);
const aiError = ref('');
const aiFeedback = ref(null);
const aiPendingAction = ref('');
const dailyLimitInput = ref(null);
const lastKnownLimit = ref(5);
const dailyUnlimited = ref(false);
const guardError = ref('');
const guardFeedback = ref('');
const guardEditing = ref(false);
let blurGuardTimer = null;

const modelPopoverOpen = ref(false);
const modelSearchQuery = ref('');
const customModelInput = ref('');
const modelSelectionDirty = ref(false);
const savingModels = ref(false);
const modelSelectionHint = ref('');
const catalogModelsDraft = ref([]);
const selectedModelsDraft = ref(null);

const fallbackProviders = Object.entries(PROVIDER_METAS).map(([id, meta]) => ({
  id,
  name: meta.name,
  custom: false,
  noKeyNeeded: Boolean(meta.noKeyNeeded),
  hasKey: false,
  keyHint: '',
  baseUrl: meta.baseUrl,
  keyLink: meta.keyLink || '',
  models: [],
}));

const providerList = computed(() => {
  const fromServer = props.wb.connectionData.value?.providers;
  return Array.isArray(fromServer) && fromServer.length ? fromServer : fallbackProviders;
});

const cleanProviderOptions = computed(() => providerList.value.map(p => {
  if (!p.hasKey) return { label: p.name, value: p.id };
  const visibleLen = Array.isArray(p.visibleModels)
    ? p.visibleModels.length
    : (Array.isArray(p.models) ? p.models.length : 0);
  const suffix = visibleLen > 0 ? `已配密钥 · 工作区显示 ${visibleLen} 个` : '已配密钥 · 已隐藏工作区展示';
  return { label: `${p.name}（${suffix}）`, value: p.id };
}));

const currentProvider = computed(() => (
  providerList.value.find(p => p.id === selectedProviderId.value)
  || providerList.value[0]
  || fallbackProviders[0]
));

const headerStatusText = computed(() => {
  const data = props.wb.connectionData.value;
  if (data?.configured) {
    return `当前使用：${data.providerName || data.provider} · ${data.model}`;
  }
  return statusView.value.reason;
});

const normalizedUrlPreview = computed(() => {
  const clean = (aiForm.baseUrl || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  return clean ? `实际请求：${clean}/chat/completions` : '请填写完整接口地址，如 https://api.deepseek.com';
});

const apiKeyPlaceholder = computed(() => {
  if (currentProvider.value.noKeyNeeded) return '本地 Ollama 默认无需 API Key';
  const defaultSavedLabel = isMultiTenant.value ? '已服务端加密托管' : '已本机 DPAPI 加密保存';
  const inputLabel = isMultiTenant.value ? '服务端 HKDF + AES-256-GCM 加密托管' : '本机 DPAPI 加密保存';
  if (currentProvider.value.hasKey) {
    const hint = currentProvider.value.keyHint || defaultSavedLabel;
    return `${hint}（仅更换密钥时再填）`;
  }
  return `请输入 API Key（${inputLabel}）`;
});

const apiKeyHelperText = computed(() => {
  if (currentProvider.value.noKeyNeeded) return '直接点击保存即可启用本机 Ollama 并同步模型到工作区。';
  if (currentProvider.value.hasKey) {
    return isMultiTenant.value
      ? '已按你的账号加密托管在服务端；修改地址、拉取模型或开关防刷护栏均无需重填。'
      : '已加密保存在本机；修改地址、拉取模型或开关防刷护栏均无需重填。';
  }
  return '按渠道单独加密保存，互不覆盖；保存后模型将自动出现在工作区下拉列表。';
});

const budgetLine = computed(() => {
  const s = statusView.value.usageSummary;
  if (!s) return props.wb.aiConnection.loading ? '护栏状态读取中' : '护栏配置暂不可读';
  return s.unlimited
    ? '每日防刷上限：已关闭每日上限（仍保留单次防爆与并发锁）'
    : `每日防刷上限：日上限 ¥${Number(s.dailyLimitCny).toFixed(2)}（北京时间 00:00 自动重置）`;
});

const effectiveSelectedSet = computed(() => (
  selectedModelsDraft.value === null ? new Set(catalogModelsDraft.value) : new Set(selectedModelsDraft.value)
));

const checkedModelsList = computed(() => (
  catalogModelsDraft.value.filter(m => effectiveSelectedSet.value.has(m))
));

const allModelsChecked = computed(() => (
  catalogModelsDraft.value.length > 0 && checkedModelsList.value.length === catalogModelsDraft.value.length
));

const someModelsChecked = computed(() => (
  checkedModelsList.value.length > 0 && checkedModelsList.value.length < catalogModelsDraft.value.length
));

const filteredCatalogModels = computed(() => {
  const q = modelSearchQuery.value.trim().toLowerCase();
  if (!q) return catalogModelsDraft.value;
  return catalogModelsDraft.value.filter(m => m.toLowerCase().includes(q));
});

const modelCountLabel = computed(() => {
  if (!catalogModelsDraft.value.length) return '暂未拉取模型';
  if (savingModels.value) return '正在保存模型选择…';
  return `工作区显示 ${checkedModelsList.value.length} / ${catalogModelsDraft.value.length} 个`;
});

const modelTriggerSummary = computed(() => {
  if (!catalogModelsDraft.value.length) {
    return '暂未拉取模型（请先测试连通或手动添加）';
  }
  if (selectedModelsDraft.value === null || allModelsChecked.value) {
    return `全部 ${catalogModelsDraft.value.length} 个模型（点击勾选筛选）`;
  }
  if (!checkedModelsList.value.length) {
    return '未勾选模型（工作区下拉框暂隐藏此渠道）';
  }
  const preview = checkedModelsList.value.slice(0, 2).join('、');
  return checkedModelsList.value.length > 2
    ? `已选 ${checkedModelsList.value.length} 个：${preview}…`
    : `已选 ${checkedModelsList.value.length} 个：${preview}`;
});

const NON_CHAT_MODEL_RE = /(?:^|[-_.:/])(asr|tts|voiceclone|voicedesign|embedding|rerank|whisper|dall-e|moderation|realtime|audio|speech|video|image)(?:$|[-_.:/])/i;

function isNonChatModel(modelId) {
  return NON_CHAT_MODEL_RE.test(String(modelId || ''));
}

function isModelActiveInWorkspace(modelId) {
  const data = props.wb.connectionData.value;
  return Boolean(data?.configured && data.providerId === currentProvider.value.id && data.model === modelId);
}

function syncModelsDraftFromProvider(provider, { force = true } = {}) {
  if (!provider) return;
  if (!force && modelSelectionDirty.value) return;
  catalogModelsDraft.value = Array.isArray(provider.models) ? [...provider.models] : [];
  selectedModelsDraft.value = Array.isArray(provider.selectedModels) ? [...provider.selectedModels] : null;
  modelSelectionDirty.value = false;
  modelSelectionHint.value = '';
}

function syncGuardFromSummary(summary) {
  if (!summary) return;
  const rawLast = typeof summary.lastDailyLimitCny === 'number' && Number.isFinite(summary.lastDailyLimitCny) && summary.lastDailyLimitCny >= 0.5
    ? summary.lastDailyLimitCny
    : null;
  const currentLimit = typeof summary.dailyLimitCny === 'number' && Number.isFinite(summary.dailyLimitCny) && summary.dailyLimitCny >= 0.5
    ? summary.dailyLimitCny
    : null;
  if (rawLast !== null) {
    lastKnownLimit.value = rawLast;
  } else if (currentLimit !== null) {
    lastKnownLimit.value = currentLimit;
  }
  if (!guardEditing.value) {
    dailyUnlimited.value = Boolean(summary.unlimited);
    dailyLimitInput.value = summary.unlimited ? null : (currentLimit ?? lastKnownLimit.value);
  }
}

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

function syncAiFromStatus() {
  const data = props.wb.connectionData.value;
  const preferredId = data?.providerId || data?.provider || 'DeepSeek';
  const match = providerList.value.find(p => p.id === preferredId) || providerList.value[0];
  if (match) {
    selectedProviderId.value = match.id;
    aiForm.baseUrl = match.baseUrl || '';
    syncModelsDraftFromProvider(match);
  }
  syncGuardFromSummary(data?.usageSummary);
}

watch(() => props.wb.connectionData.value, data => {
  if (!data) return;
  syncGuardFromSummary(data.usageSummary);
  if (props.wb.settingsOpen.value && !modelSelectionDirty.value) {
    const match = providerList.value.find(p => p.id === selectedProviderId.value);
    if (match) syncModelsDraftFromProvider(match, { force: false });
  }
});

watch(() => props.wb.settingsOpen.value, open => {
  if (open) {
    syncProfileFromState();
    syncAiFromStatus();
    profileError.value = '';
    playbookError.value = '';
    editingPlaybookId.value = '';
    aiError.value = '';
    aiFeedback.value = null;
    guardError.value = '';
    guardFeedback.value = '';
    guardEditing.value = false;
    modelPopoverOpen.value = false;
    modelSearchQuery.value = '';
    customModelInput.value = '';
    passwordError.value = '';
    passwordForm.currentPassword = '';
    passwordForm.newPassword = '';
    passwordForm.confirmPassword = '';
    addingCustom.value = false;
    if (props.wb.settingsTab.value === 'logs') {
      void props.wb.loadUsageLogs();
    }
  } else {
    if (blurGuardTimer) {
      window.clearTimeout(blurGuardTimer);
      blurGuardTimer = null;
    }
    if (isGuardInputDirty() && !props.wb.busy.value) {
      try {
        const nextLimit = parseValidDailyLimit(dailyUnlimited.value);
        void persistGuardRequest(nextLimit, { showToast: false }).catch(() => {});
      } catch {
        // 弹窗已关闭时忽略无效未提交草稿数字
      }
    }
    if (modelSelectionDirty.value && !props.wb.busy.value && (currentProvider.value.hasKey || currentProvider.value.noKeyNeeded)) {
      void persistModelVisibility({ silent: true });
    }
    modelPopoverOpen.value = false;
  }
});

watch(profileForm, () => {
  props.wb.profileDirty.value = Boolean(profileBaseline.value) && JSON.stringify(profileForm) !== profileBaseline.value;
}, { deep: true });

function switchTab(tab) {
  props.wb.settingsTab.value = tab;
  if (tab === 'ai') {
    syncGuardFromSummary(props.wb.connectionData.value?.usageSummary);
    props.wb.loadRemoteBalance();
  } else if (tab === 'logs') {
    void props.wb.loadUsageLogs();
  }
}

function logStatusLabel(status) {
  if (status === 'success') return '成功';
  if (status === 'failed') return '失败';
  return '进行中';
}

function logStatusTagType(status) {
  if (status === 'success') return 'success';
  if (status === 'failed') return 'error';
  return 'warning';
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatUsageCost(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || num <= 0) return '¥0.00';
  if (num < 0.01) return `¥${num.toFixed(4)}`;
  return `¥${num.toFixed(2)}`;
}

function clearAiFeedback() {
  aiError.value = '';
  aiFeedback.value = null;
}

function onProviderChange(nextId) {
  selectedProviderId.value = nextId;
  const found = providerList.value.find(p => p.id === nextId);
  aiForm.baseUrl = found?.baseUrl || '';
  aiForm.apiKey = '';
  modelPopoverOpen.value = false;
  modelSearchQuery.value = '';
  customModelInput.value = '';
  syncModelsDraftFromProvider(found);
  clearAiFeedback();
}

function refreshAllAi() {
  if (props.wb.busy.value) return;
  props.wb.loadConnectionStatus();
  props.wb.loadRemoteBalance();
}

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

function parseValidDailyLimit(nextUnlimited) {
  if (nextUnlimited) return null;
  const numeric = Number(dailyLimitInput.value);
  if (dailyLimitInput.value === null || dailyLimitInput.value === '' || !Number.isFinite(numeric) || numeric < 0.5 || numeric > 1000) {
    throw new Error('每日防刷上限须为 0.5 到 1000 之间的数字。');
  }
  return Math.round(numeric * 100) / 100;
}

async function persistGuardRequest(nextLimit, { showToast = true } = {}) {
  guardError.value = '';
  await props.wb.request('/api/connection/guard', {
    method: 'POST',
    body: { dailyLimitCny: nextLimit },
  });
  await props.wb.loadConnectionStatus();
  if (nextLimit !== null) {
    lastKnownLimit.value = nextLimit;
    dailyLimitInput.value = nextLimit;
    guardFeedback.value = `已生效：每日上限 ¥${nextLimit.toFixed(2)}（重启后自动保留）`;
  } else {
    guardFeedback.value = '已生效：已关闭每日上限（仍保留单次防爆与并发锁）';
  }
  if (showToast) {
    props.wb.showToast(nextLimit === null ? '已关闭每日上限（仍保留单次防爆与并发锁）' : `已将每日防刷上限设为 ¥${nextLimit.toFixed(2)}`);
  }
}

function isGuardInputDirty() {
  if (dailyUnlimited.value) return false;
  const summary = props.wb.connectionData.value?.usageSummary;
  if (!summary || summary.unlimited) return true;
  if (dailyLimitInput.value === null || dailyLimitInput.value === '') return false;
  const rounded = Math.round(Number(dailyLimitInput.value) * 100) / 100;
  return Number.isFinite(rounded) && rounded !== Number(summary.dailyLimitCny);
}

function saveGuard(nextUnlimited = dailyUnlimited.value) {
  if (blurGuardTimer) {
    window.clearTimeout(blurGuardTimer);
    blurGuardTimer = null;
  }
  guardEditing.value = false;
  props.wb.runAction(guardError, async () => {
    const nextLimit = parseValidDailyLimit(nextUnlimited);
    await persistGuardRequest(nextLimit, { showToast: true });
  });
}

function commitGuardInput() {
  if (dailyUnlimited.value) return;
  saveGuard(false);
}

function onGuardInputFocus() {
  guardEditing.value = true;
  if (blurGuardTimer) {
    window.clearTimeout(blurGuardTimer);
    blurGuardTimer = null;
  }
}

function onGuardInputBlur() {
  guardEditing.value = false;
  if (blurGuardTimer) window.clearTimeout(blurGuardTimer);
  // 延迟片刻再保存，避免用户在改完数字后立刻点「保存渠道设置」或「应用」时因全局 busy 被吞点击。
  blurGuardTimer = window.setTimeout(async () => {
    blurGuardTimer = null;
    if (props.wb.busy.value || !isGuardInputDirty()) return;
    try {
      const nextLimit = parseValidDailyLimit(dailyUnlimited.value);
      await persistGuardRequest(nextLimit, { showToast: false });
    } catch (error) {
      guardError.value = error?.message || '保存每日防刷上限失败。';
    }
  }, 160);
}

function onToggleUnlimited(checked) {
  if (blurGuardTimer) {
    window.clearTimeout(blurGuardTimer);
    blurGuardTimer = null;
  }
  guardEditing.value = false;
  dailyUnlimited.value = checked;
  if (!checked) {
    const summary = props.wb.connectionData.value?.usageSummary;
    const restored = (typeof summary?.lastDailyLimitCny === 'number' && summary.lastDailyLimitCny >= 0.5)
      ? summary.lastDailyLimitCny
      : (lastKnownLimit.value >= 0.5 ? lastKnownLimit.value : 5);
    dailyLimitInput.value = restored;
  } else {
    dailyLimitInput.value = null;
  }
  saveGuard(checked);
}

function toggleSelectAllModels(checked) {
  if (!catalogModelsDraft.value.length) return;
  selectedModelsDraft.value = checked ? [...catalogModelsDraft.value] : [];
  modelSelectionDirty.value = true;
  modelSelectionHint.value = '';
}

function toggleSingleModel(modelId, checked) {
  const next = new Set(effectiveSelectedSet.value);
  if (checked) {
    next.add(modelId);
  } else {
    next.delete(modelId);
  }
  selectedModelsDraft.value = catalogModelsDraft.value.filter(m => next.has(m));
  modelSelectionDirty.value = true;
  modelSelectionHint.value = '';
}

function addCustomModelEntry() {
  const clean = customModelInput.value.trim();
  if (!clean) return;
  if (clean.length > 120 || /[\0\r\n]/.test(clean)) {
    aiError.value = '模型 ID 长度须在 1 到 120 个字符内，且不能包含换行。';
    return;
  }
  if (!catalogModelsDraft.value.includes(clean)) {
    catalogModelsDraft.value = [...catalogModelsDraft.value, clean];
  }
  if (Array.isArray(selectedModelsDraft.value) && !selectedModelsDraft.value.includes(clean)) {
    selectedModelsDraft.value = [...selectedModelsDraft.value, clean];
  }
  customModelInput.value = '';
  modelSelectionDirty.value = true;
  modelSelectionHint.value = '';
}

async function persistModelVisibility({ silent = false } = {}) {
  const cur = currentProvider.value;
  if (!cur.hasKey && !cur.noKeyNeeded) return;
  if (!modelSelectionDirty.value || savingModels.value) return;
  savingModels.value = true;
  try {
    const res = await props.wb.request('/api/connection/provider', {
      method: 'POST',
      body: {
        id: cur.id,
        name: cur.name,
        baseUrl: aiForm.baseUrl.trim() || cur.baseUrl,
        custom: cur.custom,
        noKeyNeeded: cur.noKeyNeeded,
        syncModels: false,
        models: catalogModelsDraft.value,
        selectedModels: selectedModelsDraft.value,
      },
    });
    await props.wb.loadConnectionStatus();
    const updatedProvider = res?.providers?.find(p => p.id === (res.savedProviderId || cur.id));
    if (updatedProvider) {
      syncModelsDraftFromProvider(updatedProvider, { force: true });
    } else {
      modelSelectionDirty.value = false;
    }
    const visibleCount = updatedProvider?.visibleModels?.length ?? checkedModelsList.value.length;
    modelSelectionHint.value = `已保存工作区可见模型（${visibleCount} / ${catalogModelsDraft.value.length} 个）`;
    if (!silent) props.wb.showToast(modelSelectionHint.value);
  } catch (error) {
    aiError.value = error?.message || '保存可见模型失败。';
  } finally {
    savingModels.value = false;
  }
}

function onModelPopoverToggle(show) {
  if (show) {
    modelSearchQuery.value = '';
    return;
  }
  if (modelSelectionDirty.value && !props.wb.busy.value && (currentProvider.value.hasKey || currentProvider.value.noKeyNeeded)) {
    void persistModelVisibility({ silent: true });
  }
}

function submitProvider(syncModels = true, activate = false, mode = syncModels ? 'test' : 'save') {
  if (blurGuardTimer) {
    window.clearTimeout(blurGuardTimer);
    blurGuardTimer = null;
  }
  guardEditing.value = false;
  aiPendingAction.value = mode;
  clearAiFeedback();
  props.wb.runAction(aiError, async () => {
    const startedAt = performance.now();
    try {
      if (isGuardInputDirty()) {
        const nextLimit = parseValidDailyLimit(dailyUnlimited.value);
        await persistGuardRequest(nextLimit, { showToast: false });
      }
      const cur = currentProvider.value;
      const apiKey = aiForm.apiKey.trim();
      const payload = {
        id: cur.id,
        name: cur.name,
        baseUrl: aiForm.baseUrl.trim(),
        apiKey,
        custom: cur.custom,
        noKeyNeeded: cur.noKeyNeeded,
        syncModels,
        activate,
      };
      if (catalogModelsDraft.value.length && (modelSelectionDirty.value || !syncModels)) {
        payload.models = catalogModelsDraft.value;
      }
      if (selectedModelsDraft.value !== null) {
        payload.selectedModels = selectedModelsDraft.value;
      }
      const res = await props.wb.request('/api/connection/provider', {
        method: 'POST',
        body: payload,
      });
      const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
      aiForm.apiKey = '';
      await props.wb.loadConnectionStatus();
      props.wb.loadRemoteBalance();
      const updatedProvider = res?.providers?.find(p => p.id === (res.savedProviderId || cur.id));
      if (updatedProvider) syncModelsDraftFromProvider(updatedProvider, { force: true });

      const count = Array.isArray(res?.observedModelIds) ? res.observedModelIds.length : 0;
      const visibleCount = updatedProvider?.visibleModels?.length ?? updatedProvider?.models?.length ?? 0;
      const balanceNote = typeof res?.verifiedBalance === 'number'
        ? `（官网余额 ¥${Number(res.verifiedBalance).toFixed(2)}）`
        : '';

      if (res?.syncWarning) {
        aiFeedback.value = {
          type: 'warning',
          title: `渠道「${cur.name}」配置已保存（${elapsedMs}ms），但未拉取到模型列表`,
          detail: res.syncWarning,
        };
        props.wb.showToast(res.syncWarning);
      } else if (count > 0) {
        aiFeedback.value = {
          type: 'success',
          title: `连通测试成功（${elapsedMs}ms）· 「${cur.name}」已就绪`,
          detail: `已从接口同步 ${count} 个模型${balanceNote}；当前工作区可见 ${visibleCount} 个模型（可在上方复选框筛选）。`,
        };
        props.wb.showToast(`连通成功，已同步 ${count} 个模型`);
      } else {
        aiFeedback.value = {
          type: 'success',
          title: `「${cur.name}」配置已保存（${elapsedMs}ms）`,
          detail: `凭据与接口配置已生效${balanceNote}，当前工作区可见 ${visibleCount} 个模型。`,
        };
        props.wb.showToast(`已保存「${cur.name}」配置`);
      }
    } catch (error) {
      aiFeedback.value = {
        type: 'error',
        title: mode === 'test' ? '连通测试失败，未覆盖原有配置' : '保存渠道配置失败',
        detail: error?.message || '请检查接口地址与 API Key 后重试。',
      };
      throw error;
    } finally {
      aiPendingAction.value = '';
    }
  });
}

function testAndSyncProvider() {
  submitProvider(true, false, 'test');
}

function createCustomProvider() {
  props.wb.runAction(aiError, async () => {
    const name = customForm.name.trim();
    const baseUrl = customForm.baseUrl.trim();
    if (!name || !baseUrl) throw new Error('请填写自定义渠道名称和接口地址。');
    const res = await props.wb.request('/api/connection/provider', {
      method: 'POST',
      body: { name, baseUrl, custom: true, noKeyNeeded: false, syncModels: false },
    }).catch(async err => {
      // 首次新建自定义渠道时如无密钥先提示创建后再在下方填 Key
      throw err;
    });
    addingCustom.value = false;
    customForm.name = '';
    customForm.baseUrl = '';
    await props.wb.loadConnectionStatus();
    if (res?.savedProviderId) onProviderChange(res.savedProviderId);
    props.wb.showToast(`已新建渠道「${name}」`);
  });
}

async function removeCurrentProvider(action) {
  const cur = currentProvider.value;
  const ok = await props.wb.confirmAction(
    action === 'delete'
      ? {
          title: '删除自定义渠道',
          content: `确定删除自定义渠道「${cur.name}」吗？删除后该渠道配置与密钥将一并移除。`,
          positiveText: '确认删除',
          type: 'error',
        }
      : {
          title: '清除渠道密钥',
          content: `确定清除「${cur.name}」保存的 API Key 吗？清除后可随时重新填写。`,
          positiveText: '确认清除',
          type: 'error',
        },
  );
  if (!ok) return;
  props.wb.runAction(aiError, async () => {
    await props.wb.request('/api/connection/provider/delete', {
      method: 'POST',
      body: { id: cur.id, action },
    });
    aiForm.apiKey = '';
    await props.wb.loadConnectionStatus();
    props.wb.loadRemoteBalance();
    syncAiFromStatus();
    props.wb.showToast(action === 'delete' ? `已删除渠道「${cur.name}」` : `已清除「${cur.name}」密钥`);
  });
}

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
    syncProfileFromState();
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

function cancelAiKey() {
  if (modelSelectionDirty.value && (currentProvider.value.hasKey || currentProvider.value.noKeyNeeded)) {
    void persistModelVisibility({ silent: true });
  }
  modelPopoverOpen.value = false;
  aiForm.apiKey = '';
  clearAiFeedback();
  props.wb.closeSettings();
}

function unarchiveItem(item) {
  props.wb.runAction(null, async () => {
    await props.wb.writeState(`/api/items/${encodeURIComponent(item.id)}/unarchive`, 'POST', {}, { editorRefresh: true });
    props.wb.showToast('已恢复到待写选题');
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

async function deleteArchivedItem(item) {
  if (item.status === 'published') return;
  const ok = await props.wb.confirmAction({
    title: '彻底删除已归档内容',
    content: `确定彻底删除「${item.title}」吗？删除后无法恢复。`,
    positiveText: '彻底删除',
    type: 'error',
  });
  if (!ok) return;
  props.wb.runAction(null, async () => {
    await props.wb.writeState(`/api/items/${encodeURIComponent(item.id)}`, 'DELETE', {}, { editorRefresh: true });
    props.wb.showToast('已彻底删除');
  });
}
</script>

<style scoped>
.settings-modal-card {
  width: min(1040px, 94vw);
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(24px) saturate(180%);
  -webkit-backdrop-filter: blur(24px) saturate(180%);
  border: 1px solid rgba(0, 0, 0, 0.08);
  border-radius: 18px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.14);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.settings-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 22px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.07);
}

.inline-text-btn {
  border: none;
  background: transparent;
  padding: 0;
  font-size: 12.5px;
  color: #007aff;
  cursor: pointer;
}

.inline-text-btn:hover {
  text-decoration: underline;
}

.inline-text-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.model-picker-trigger {
  width: 100%;
  min-height: 36px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid rgba(0, 0, 0, 0.14);
  background: #ffffff;
  color: #1c1c1e;
  font-size: 13.5px;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.model-picker-trigger:hover:not(:disabled) {
  border-color: #2080f0;
}

.model-picker-trigger:focus-visible {
  outline: none;
  border-color: #2080f0;
  box-shadow: 0 0 0 2px rgba(32, 128, 240, 0.16);
}

.model-picker-trigger:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.model-picker-trigger-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.model-picker-caret {
  color: #8e8e93;
  flex-shrink: 0;
  font-size: 12px;
}

.model-picker-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: calc(100vw - 48px);
  max-height: min(320px, 60vh);
}

.model-picker-toolbar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.08);
  flex-shrink: 0;
}

.model-picker-all-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 4px;
}

.model-picker-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 170px;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}

.model-picker-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 8px;
  cursor: pointer;
}

.model-picker-item:hover {
  background: rgba(0, 0, 0, 0.04);
}

.model-picker-id {
  font-size: 13px;
  color: #1c1c1e;
  word-break: break-all;
}

.model-picker-custom-add {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid rgba(0, 0, 0, 0.08);
  flex-shrink: 0;
}

.usage-summary-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
}

.usage-stat-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border-radius: 12px;
  background: rgba(118, 118, 128, 0.07);
}

.usage-stat-label {
  font-size: 12px;
  color: #6e6e73;
}

.usage-stat-value {
  font-size: 17px;
  font-weight: 650;
  color: #1d1d1f;
  font-variant-numeric: tabular-nums;
}

.logs-filter-group {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: rgba(118, 118, 128, 0.12);
  gap: 2px;
}

.logs-filter-btn {
  border: none;
  background: transparent;
  padding: 5px 12px;
  border-radius: 8px;
  font-size: 12.5px;
  color: #6e6e73;
  cursor: pointer;
}

.logs-filter-btn.active {
  background: #ffffff;
  color: #1d1d1f;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.usage-logs-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 440px;
  overflow-y: auto;
  padding-right: 4px;
}

.usage-log-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid rgba(0, 0, 0, 0.07);
  background: rgba(255, 255, 255, 0.8);
}

.usage-log-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.usage-log-model {
  font-size: 12px;
  color: #6e6e73;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(118, 118, 128, 0.1);
}

.usage-log-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12.5px;
  color: #48484a;
  font-variant-numeric: tabular-nums;
}

.usage-log-error {
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(220, 38, 38, 0.08);
  color: #b91c1c;
  font-size: 12.5px;
  line-height: 1.5;
  word-break: break-word;
}

.usage-log-details {
  font-size: 12.5px;
  color: #48484a;
}

.usage-log-details summary {
  cursor: pointer;
  color: #007aff;
  user-select: none;
}

.usage-log-shape-meta {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 6px;
  font-size: 12px;
  color: #6e6e73;
}

.usage-log-preview {
  margin: 6px 0 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(118, 118, 128, 0.08);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 160px;
  overflow-y: auto;
}
</style>
