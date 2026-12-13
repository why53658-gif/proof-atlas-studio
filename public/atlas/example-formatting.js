import {examples} from './examples.js';
import {legacyExampleText} from './legacy-example-text.js';

const byId = new Map(examples.map(example => [example.id, example]));
const encoder = new TextEncoder();

async function matchesPrevious(value, signature) {
  if (typeof value !== 'string' || !signature || !globalThis.crypto?.subtle) return false;
  const digest = await crypto.subtle.digest('SHA-256',encoder.encode(value));
  const hex = Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
  return hex === signature;
}

export async function updateSavedExampleFormatting(saved) {
  const example = byId.get(saved.id);
  const previous = Object.hasOwn(legacyExampleText,saved.id) ? legacyExampleText[saved.id] : null;
  if (!example || !previous) return saved;
  const result = {...saved};
  if (saved.statement === previous.statement) result.statement = example.statement;
  for (const field of ['answer','pitfall']) {
    if (await matchesPrevious(saved[field],previous[field])) result[field] = example[field];
  }
  if (Array.isArray(saved.steps)) {
    result.steps = await Promise.all(saved.steps.map(async (step,index) => {
      const prior = previous.steps[index];
      const formatted = example.steps[index];
      if (!prior || !formatted) return step;
      const updated = {...step};
      for (const field of ['title','body']) {
        if (await matchesPrevious(step[field],prior[field])) updated[field] = formatted[field];
      }
      return updated;
    }));
  }
  return result;
}

export function previousExampleStatement(id) {
  return Object.hasOwn(legacyExampleText,id) ? legacyExampleText[id].statement : '';
}

