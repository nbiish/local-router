import { ProxyProvider } from '../types';
import dotenv from 'dotenv';
dotenv.config();

function getGroqBaseUrl(): string {
  return (process.env.LOCAL_ROUTER_PROVIDER_GROQ_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
}

function getGroqApiKey(): string | undefined {
  return process.env.LOCALROUTER_GROQ_API_KEY || process.env.GROQ_API_KEY;
}

const provider: ProxyProvider = {
  name: 'groq',
  baseUrl: 'https://api.groq.com/openai/v1',
  getHeaders: () => {
    const key = getGroqApiKey();
    if (!key) throw new Error('GROQ_API_KEY is not set in the environment');
    return {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${key}`
    };
  },
  getModels: async () => {
    // Lazy-load the models only when specifically requested
    const key = getGroqApiKey();
    if (!key) throw new Error('GROQ_API_KEY is not set in the environment');
    const res = await fetch(`${getGroqBaseUrl()}/models`, {
      headers: {
        'Authorization': `Bearer ${key}`
      },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    if (!Array.isArray(data?.data) || data.data.length === 0) {
      throw new Error('Empty model list');
    }
    return data.data;
  }
};

export default provider;
