// Conexión con el modelo de lenguaje, enchufable por .env (LLM_PROVIDER, LLM_API_KEY, LLM_MODEL...).
// Sin proveedor configurado, o con la organización con el LLM apagado, devuelve null y los agentes
// siguen funcionando con reglas y plantillas. Al modelo se le manda solo lo mínimo necesario.
import { LLM } from '../config/env.js';

const URL_OPENAI_COMPATIBLE = {
  openai: 'https://api.openai.com/v1',
  zai: 'https://api.z.ai/api/paas/v4',
  ollama: 'http://localhost:11434/v1',
};

// El modelo se elige en LLM_MODEL (los nombres cambian seguido: no se adivina uno por defecto).
export const llmDisponible = (org) => LLM.activo && Boolean(LLM.modelo) && org?.llmActivo !== false;

/**
 * Pide una respuesta de texto al modelo. sistema: instrucciones; usuario: el pedido.
 * Devuelve el texto o null si no hay modelo o si falla (los agentes nunca dependen de que responda).
 */
export async function completar({ sistema, usuario, maxTokens }, { org, fetchImpl = fetch } = {}) {
  if (!llmDisponible(org)) return null;
  const modelo = LLM.modelo;
  const tope = maxTokens || Math.min(LLM.maxTokens, 800);
  try {
    let r;
    if (LLM.proveedor === 'anthropic') {
      r = await fetchImpl(`${LLM.baseUrl || 'https://api.anthropic.com'}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': LLM.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: modelo, max_tokens: tope, temperature: LLM.temperatura, system: sistema, messages: [{ role: 'user', content: usuario }] }),
        signal: AbortSignal.timeout(20000),
      });
      if (!r.ok) return null;
      const j = await r.json();
      return (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim() || null;
    }
    if (LLM.proveedor === 'gemini') {
      r = await fetchImpl(`${LLM.baseUrl || 'https://generativelanguage.googleapis.com'}/v1beta/models/${modelo}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': LLM.apiKey },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: sistema }] }, contents: [{ role: 'user', parts: [{ text: usuario }] }], generationConfig: { maxOutputTokens: tope, temperature: LLM.temperatura } }),
        signal: AbortSignal.timeout(20000),
      });
      if (!r.ok) return null;
      const j = await r.json();
      return (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim() || null;
    }
    // openai, zai y ollama hablan el mismo formato
    const base = LLM.baseUrl || URL_OPENAI_COMPATIBLE[LLM.proveedor];
    r = await fetchImpl(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(LLM.apiKey ? { authorization: `Bearer ${LLM.apiKey}` } : {}) },
      body: JSON.stringify({ model: modelo, max_tokens: tope, temperature: LLM.temperatura, messages: [{ role: 'system', content: sistema }, { role: 'user', content: usuario }] }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    return j.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}
