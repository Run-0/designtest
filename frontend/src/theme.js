// iOS / macOS 极简流畅结构 + 珊瑚红（#ff2442）主交互色主题覆盖
export const iosThemeOverrides = {
  common: {
    primaryColor: '#ff2442',
    primaryColorHover: '#e61e3a',
    primaryColorPressed: '#cc1832',
    primaryColorSuppl: '#ff4d67',
    infoColor: '#007aff',
    infoColorHover: '#0066d6',
    successColor: '#047857',
    successColorHover: '#065f46',
    warningColor: '#b45309',
    errorColor: '#ff2442',
    errorColorHover: '#e61e3a',
    bodyColor: '#f5f5f7',
    cardColor: '#ffffff',
    modalColor: 'rgba(255, 255, 255, 0.94)',
    popoverColor: 'rgba(255, 255, 255, 0.96)',
    tableColor: '#ffffff',
    inputColor: '#ffffff',
    inputColorDisabled: '#f2f2f7',
    textColorBase: '#1d1d1f',
    textColor1: '#1d1d1f',
    textColor2: '#48484a',
    textColor3: '#8e8e93',
    placeholderColor: '#aeaeb2',
    borderColor: 'rgba(0, 0, 0, 0.08)',
    dividerColor: 'rgba(0, 0, 0, 0.07)',
    borderRadius: '12px',
    borderRadiusSmall: '8px',
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
    fontSize: '14px',
  },
  Button: {
    borderRadiusMedium: '10px',
    borderRadiusSmall: '8px',
    borderRadiusTiny: '7px',
    fontWeight: '500',
    heightMedium: '36px',
    heightSmall: '30px',
    paddingMedium: '0 16px',
    paddingSmall: '0 12px',
  },
  Card: {
    borderRadius: '16px',
    paddingMedium: '22px 24px',
    borderColor: 'rgba(0, 0, 0, 0.07)',
  },
  Input: {
    borderRadius: '10px',
    border: '1px solid rgba(0, 0, 0, 0.1)',
    borderHover: '1px solid rgba(0, 0, 0, 0.2)',
    borderFocus: '1px solid #ff2442',
    boxShadowFocus: '0 0 0 3px rgba(255, 36, 66, 0.12)',
  },
  Select: {
    peers: {
      InternalSelection: {
        borderRadius: '10px',
        border: '1px solid rgba(0, 0, 0, 0.1)',
        borderHover: '1px solid rgba(0, 0, 0, 0.2)',
        borderActive: '1px solid #ff2442',
        borderFocus: '1px solid #ff2442',
        boxShadowFocus: '0 0 0 3px rgba(255, 36, 66, 0.12)',
      },
      InternalSelectMenu: {
        borderRadius: '12px',
      },
    },
  },
  Tabs: {
    tabBorderRadius: '10px',
    colorSegment: 'rgba(118, 118, 128, 0.12)',
    tabColorSegment: '#ffffff',
    tabFontWeightActive: '600',
    tabTextColorActiveSegment: '#1d1d1f',
    tabTextColorSegment: '#6e6e73',
  },
  Dialog: {
    borderRadius: '18px',
  },
  Tag: {
    borderRadius: '999px',
  },
  Alert: {
    borderRadius: '12px',
  },
};

export const PAGE_NAMES = {
  planning: '待写选题',
  idea: '评估新想法',
  studio: '创作空间',
  sources: '知识库',
  publish: '发布管理',
  report: '数据复盘',
  diagnose: 'AI 诊断',
};

export const STATUS_META = {
  idea: { label: '待起草', type: 'default' },
  draft: { label: '草稿', type: 'warning' },
  reviewed: { label: '已检查', type: 'info' },
  approved: { label: '待发布', type: 'success' },
  published: { label: '已发布', type: 'success' },
};

export const PROVIDER_METAS = {
  DeepSeek: { name: 'DeepSeek', defaultModel: 'deepseek-flash', baseUrl: 'https://api.deepseek.com', keyLink: 'https://platform.deepseek.com/api_keys' },
  Qwen: { name: '通义千问 Qwen', defaultModel: 'qwen-plus', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', keyLink: 'https://bailian.console.aliyun.com/' },
  Kimi: { name: 'Kimi / 月之暗面', defaultModel: 'kimi-latest', baseUrl: 'https://api.moonshot.cn/v1', keyLink: 'https://platform.moonshot.cn/console/api-keys' },
  Zhipu: { name: '智谱 GLM', defaultModel: 'glm-4-plus', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', keyLink: 'https://open.bigmodel.cn/' },
  MiMo: { name: '小米 MiMo', defaultModel: 'mimo-v2.6-flash', baseUrl: 'https://api.xiaomimimo.com/v1', keyLink: 'https://platform.xiaomimimo.com' },
  SiliconFlow: { name: '硅基流动 SiliconFlow', defaultModel: 'Qwen/Qwen2.5-72B-Instruct', baseUrl: 'https://api.siliconflow.cn/v1', keyLink: 'https://cloud.siliconflow.cn/' },
  OpenAI: { name: 'OpenAI', defaultModel: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1', keyLink: 'https://platform.openai.com/api-keys' },
  Gemini: { name: 'Google Gemini', defaultModel: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyLink: 'https://aistudio.google.com/app/apikey' },
  Ollama: { name: '本地 Ollama', defaultModel: 'qwen2.5:14b', baseUrl: 'http://127.0.0.1:11434/v1', keyLink: '', noKeyNeeded: true },
};
