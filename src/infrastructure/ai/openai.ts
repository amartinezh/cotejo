/**
 * Helpers compartidos para los adapters que usan OpenAI.
 */
import OpenAI from "openai";

export function createOpenAI(apiKey: string): OpenAI {
  return new OpenAI({ apiKey });
}

/** Devuelve el texto de la primera opcion de un chat completion. */
export function chatText(completion: OpenAI.Chat.Completions.ChatCompletion): string {
  return completion.choices[0]?.message?.content ?? "";
}

/**
 * Extrae el primer objeto/array JSON de un texto, tolerando ```json fences```
 * o prosa alrededor. Lanza si no hay JSON valido.
 */
export function extractJson<T>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]! : text;

  const start = candidate.search(/[[{]/);
  if (start === -1) throw new Error("La respuesta del modelo no contiene JSON.");

  const open = candidate[start]!;
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < candidate.length; i++) {
    const c = candidate[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) {
        return JSON.parse(candidate.slice(start, i + 1)) as T;
      }
    }
  }
  throw new Error("JSON sin cierre balanceado en la respuesta del modelo.");
}
