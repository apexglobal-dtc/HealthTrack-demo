// Prompts shared by both AI adapters (Claude Artifact `sample` and the server Anthropic SDK).
// Every model answer is parsed as JSON and validated by the service before it is shown.

export function foodPrompt({ note, foodNames, hasImage }) {
  return `You estimate what is on a plate for a wellness app's food log.
${hasImage ? 'Look at the photo.' : 'There is no photo; use the description only.'}${note ? `\nThe user's note: "${String(note).slice(0, 300)}"` : ''}
List each distinct food (max 6). For each give a gram range for the portion shown and your confidence 0..1.
Prefer names from this food list when one fits (use the exact name in "match"): ${foodNames.slice(0, 120).join('; ')}.
Reply with ONLY JSON: {"items":[{"name":string,"match":string|null,"grams_low":number,"grams_high":number,"confidence":number}]}`;
}

// Photo readers (scale display, packaged-food label, restaurant menu). Each reads what is printed first;
// anything the model fills in from its own knowledge is flagged so the app can label it as an estimate.
export function readPrompt({ kind, note, hasImage }) {
  const n = note ? `\nThe user's note: "${String(note).slice(0, 300)}"` : '';
  const look = hasImage ? 'Look at the photo.' : 'There is no photo; use the note only.';
  if (kind === 'scale') {
    return `You read the number on a bathroom scale display for a wellness app. ${look}${n}
Read only the weight digits shown on the display. Do not guess a weight if the digits are not readable.
If the display shows stones and pounds, convert to pounds. If no unit is visible, give your best guess of the unit from the scale's markings and lower the confidence.
Reply with ONLY JSON: {"value": number|null, "unit": "kg"|"lb"|null, "confidence": number, "issue": string|null}
"issue" is a short reason when the reading is unclear (glare, blur, display off, not a scale), otherwise null.`;
  }
  if (kind === 'label') {
    return `You read the nutrition facts panel on packaged food for a wellness app. ${look}${n}
Copy the numbers exactly as printed. Never invent a value: use null for anything not printed or not readable.
Give values per serving as printed, and per 100 g if that column is printed too.
Reply with ONLY JSON: {"readable": boolean, "product": string|null, "serving_desc": string|null, "serving_g": number|null, "servings_per_pack": number|null,
"per_serving": {"kcal": number|null, "protein": number|null, "carbs": number|null, "fat": number|null, "fiber": number|null},
"per_100g": {"kcal": number|null, "protein": number|null, "carbs": number|null, "fat": number|null, "fiber": number|null} | null,
"confidence": number, "issue": string|null}
Set "readable" false when there is no nutrition panel in view or the numbers cannot be read.`;
  }
  if (kind === 'menu') {
    return `You read a restaurant or fast food menu for a wellness app: a menu board, a printed menu, an order screen at the register, a receipt, or the user's note naming the restaurant and items. ${look}${n}
List the food and drink items you can see (max 14). For each, copy the calories if they are printed next to the item and set "printed" true.
If calories are not printed, give your best estimate for that restaurant's standard portion from its published nutrition, set "printed" false, and lower the confidence.
Protein, carbs, fat and fiber are estimates unless printed. Use null for a value you cannot estimate.
Reply with ONLY JSON: {"restaurant": string|null, "items":[{"name": string, "price": string|null, "kcal": number|null, "protein": number|null, "carbs": number|null, "fat": number|null, "fiber": number|null, "printed": boolean, "confidence": number}], "issue": string|null}`;
  }
  throw new Error('unknown reader');
}

export function labsPrompt({ text, markers }) {
  return `Extract blood test results from this lab report text for a wellness app. Only extract these markers:
${markers.map((m) => `- ${m.key}: ${m.name} (usual unit ${m.unit})`).join('\n')}
For each marker found, return the numeric result exactly as printed, its unit, and a short snippet of the source line. Also find the collection date (YYYY-MM-DD) if present. Do not interpret or diagnose. Skip markers that are not present.
Reply with ONLY JSON: {"testDate": string|null, "markers":[{"key":string,"value":number,"unit":string,"snippet":string}]}

REPORT TEXT:
${text}`;
}

export function parseJson(text) {
  if (text == null) return null;
  if (typeof text === 'object') return text;
  const s = String(text);
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

export function dataUrlToBlob(dataUrl) {
  const [head, b64] = dataUrl.split(',');
  const mime = /data:([^;]+)/.exec(head)?.[1] || 'image/jpeg';
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}
