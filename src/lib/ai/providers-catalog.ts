// 18 Built-In Multi-Provider Presets + Custom OpenAI/Anthropic-Compatible Endpoints
//
// Loaded only by the API Key modal, which is code-split: the landing page ships none of it.

import type { ProviderProtocol } from "./byok";

export type { ProviderProtocol };

export type ProviderCategory =
  | "Direct Frontier"
  | "Global & Chinese APIs"
  | "Gateways"
  | "Local & Self-Hosted"
  | "Custom";

export interface ProviderPreset {
  presetId: string;
  name: string;
  category: ProviderCategory;
  protocol: ProviderProtocol;
  defaultBaseUrl: string;
  defaultModel: string;
  recommendedModels: string[];
  supportsVision: boolean;
  requiresKey: boolean;
  keyPlaceholder: string;
  description: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  // Direct Frontier
  {
    presetId: "anthropic",
    name: "Anthropic",
    category: "Direct Frontier",
    protocol: "anthropic",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-6",
    recommendedModels: ["claude-sonnet-4-6", "claude-opus-4-6", "claude-sonnet-4-5", "claude-haiku-4-5"],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "sk-ant-...",
    description: "Direct Anthropic API for frontier CAD coding & vision critique",
  },
  {
    presetId: "openai",
    name: "OpenAI",
    category: "Direct Frontier",
    protocol: "openai",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-5",
    recommendedModels: ["gpt-5", "gpt-5-mini", "gpt-5.2", "gpt-4.1", "gpt-4o", "o3", "o4-mini"],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "sk-...",
    description: "Direct OpenAI API with GPT-5 / GPT-4.1 / o3 reasoning & vision",
  },
  {
    presetId: "google",
    name: "Google Gemini",
    category: "Direct Frontier",
    protocol: "google",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-2.5-pro",
    recommendedModels: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.0-flash"],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "AIza...",
    description: "Google AI Studio Gemini 2.5 Pro & fast Flash multimodal models",
  },

  // Global & Chinese OpenAI-Compatible APIs
  {
    presetId: "deepseek",
    name: "DeepSeek",
    category: "Global & Chinese APIs",
    protocol: "openai",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    recommendedModels: ["deepseek-chat", "deepseek-reasoner"],
    supportsVision: false,
    requiresKey: true,
    keyPlaceholder: "sk-...",
    description: "DeepSeek V3 / R1 high-value coding & geometric reasoning",
  },
  {
    presetId: "xai",
    name: "xAI Grok",
    category: "Global & Chinese APIs",
    protocol: "openai",
    defaultBaseUrl: "https://api.x.ai/v1",
    defaultModel: "grok-3",
    recommendedModels: ["grok-3", "grok-3-mini", "grok-2-vision-1212"],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "xai-...",
    description: "xAI Grok OpenAI-compatible API with vision & reasoning",
  },
  {
    presetId: "qwen",
    name: "Qwen / Bailian",
    category: "Global & Chinese APIs",
    protocol: "openai",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen-max",
    recommendedModels: ["qwen-max", "qwen-vl-max", "qwen2.5-coder-32b-instruct", "qwen-plus"],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "sk-...",
    description: "Alibaba Cloud DashScope / Bailian Qwen & Qwen-VL models",
  },
  {
    presetId: "kimi",
    name: "Kimi / Moonshot",
    category: "Global & Chinese APIs",
    protocol: "openai",
    defaultBaseUrl: "https://api.moonshot.cn/v1",
    defaultModel: "moonshot-v1-auto",
    recommendedModels: ["moonshot-v1-auto", "kimi-k2-0711-preview", "moonshot-v1-32k-vision-preview"],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "sk-...",
    description: "Moonshot AI Kimi long-context & multimodal API",
  },
  {
    presetId: "zhipu",
    name: "Zhipu GLM",
    category: "Global & Chinese APIs",
    protocol: "openai",
    defaultBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-4-plus",
    recommendedModels: ["glm-4-plus", "glm-4v-plus", "glm-4-flash"],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "id.secret",
    description: "Zhipu AI BigModel GLM-4 & GLM-4V OpenAI-compatible API",
  },
  {
    presetId: "siliconflow",
    name: "SiliconFlow",
    category: "Global & Chinese APIs",
    protocol: "openai",
    defaultBaseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "deepseek-ai/DeepSeek-V3",
    recommendedModels: [
      "deepseek-ai/DeepSeek-V3",
      "deepseek-ai/DeepSeek-R1",
      "Qwen/Qwen2.5-VL-72B-Instruct",
    ],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "sk-...",
    description: "SiliconFlow fast hosted open-weights inference hub",
  },

  {
    presetId: "groq",
    name: "Groq",
    category: "Global & Chinese APIs",
    protocol: "openai",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    recommendedModels: ["llama-3.3-70b-versatile", "qwen-2.5-coder-32b", "llama-3.2-90b-vision-preview"],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "gsk_...",
    description: "Groq LPU inference — the fastest tokens-per-second OpenAI-compatible API",
  },
  {
    presetId: "together",
    name: "Together AI",
    category: "Global & Chinese APIs",
    protocol: "openai",
    defaultBaseUrl: "https://api.together.xyz/v1",
    defaultModel: "Qwen/Qwen2.5-Coder-32B-Instruct",
    recommendedModels: [
      "Qwen/Qwen2.5-Coder-32B-Instruct",
      "deepseek-ai/DeepSeek-V3",
      "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    ],
    supportsVision: false,
    requiresKey: true,
    keyPlaceholder: "tok_...",
    description: "Together AI hosted open-weights inference across 200+ models",
  },

  // Gateways
  {
    presetId: "openrouter",
    name: "OpenRouter",
    category: "Gateways",
    protocol: "openai",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "anthropic/claude-sonnet-4.5",
    recommendedModels: [
      "anthropic/claude-sonnet-4.5",
      "google/gemini-2.5-pro",
      "openai/gpt-5",
      "openai/gpt-4o",
      "deepseek/deepseek-chat",
    ],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "sk-or-...",
    description: "Unified multi-model gateway across 300+ frontier & open models",
  },
  {
    presetId: "vercel-gateway",
    name: "Vercel AI Gateway",
    category: "Gateways",
    protocol: "openai",
    defaultBaseUrl: "https://ai-gateway.vercel.sh/v1",
    defaultModel: "anthropic/claude-sonnet-4.5",
    recommendedModels: ["anthropic/claude-sonnet-4.5", "openai/gpt-4o", "google/gemini-2.5-flash"],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "vck_...",
    description: "Vercel AI Gateway unified OpenAI-compatible routing",
  },

  // Local & Self-Hosted
  {
    presetId: "ollama",
    name: "Ollama",
    category: "Local & Self-Hosted",
    protocol: "openai",
    defaultBaseUrl: "http://localhost:11434/v1",
    defaultModel: "qwen2.5-coder:32b",
    recommendedModels: ["qwen2.5-coder:32b", "llama3.2-vision:11b", "deepseek-r1:14b"],
    supportsVision: false,
    requiresKey: false,
    keyPlaceholder: "ollama (optional)",
    description: "Local privacy-first models via Ollama OpenAI-compatible API",
  },
  {
    presetId: "lmstudio",
    name: "LM Studio",
    category: "Local & Self-Hosted",
    protocol: "openai",
    defaultBaseUrl: "http://localhost:1234/v1",
    defaultModel: "local-model",
    recommendedModels: ["local-model", "qwen2.5-coder-14b-instruct", "llava-v1.6"],
    supportsVision: false,
    requiresKey: false,
    keyPlaceholder: "lm-studio (optional)",
    description: "Local desktop server powered by LM Studio",
  },
  {
    presetId: "vllm",
    name: "vLLM / LiteLLM",
    category: "Local & Self-Hosted",
    protocol: "openai",
    defaultBaseUrl: "http://localhost:8000/v1",
    defaultModel: "Qwen/Qwen2.5-Coder-32B-Instruct",
    recommendedModels: ["Qwen/Qwen2.5-Coder-32B-Instruct", "Qwen/Qwen2.5-VL-72B-Instruct"],
    supportsVision: true,
    requiresKey: false,
    keyPlaceholder: "token (optional)",
    description: "Self-hosted high-throughput vLLM or LiteLLM proxy endpoint",
  },

  // Custom
  {
    presetId: "custom-openai",
    name: "Custom OpenAI-Compatible",
    category: "Custom",
    protocol: "openai",
    defaultBaseUrl: "https://api.example.com/v1",
    defaultModel: "gpt-4o",
    recommendedModels: [],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "sk-...",
    description: "Any custom OpenAI-compatible chat completions endpoint",
  },
  {
    presetId: "custom-anthropic",
    name: "Custom Anthropic-Compatible",
    category: "Custom",
    protocol: "anthropic",
    defaultBaseUrl: "https://api.example.com/v1",
    defaultModel: "claude-sonnet-4-5",
    recommendedModels: [],
    supportsVision: true,
    requiresKey: true,
    keyPlaceholder: "sk-ant-...",
    description: "Any custom Anthropic Messages-compatible endpoint or enterprise proxy",
  },
];

export function findProviderPreset(presetId: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((p) => p.presetId === presetId);
}
