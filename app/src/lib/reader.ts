/**
 * Photo of a recipe → editor draft, through the `recipe` Cloud Function (cloud/functions), which
 * holds the Mistral key: first the pages are read (OCR), then the text becomes a recipe. The job
 * lives outside any screen, so it carries on if the person leaves the reading screen; a banner then
 * says when it's ready.
 */
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { create } from 'zustand';

import { idToken } from './cloud';
import type { Ingredient, Step } from './data';

export const READER_URL = 'https://us-central1-wowmiam-2fa59.cloudfunctions.net/recipe';
export const MAX_PAGES = 4;
const PAGE_WIDTH = 1600;
const PAGE_QUALITY = 0.7;

export interface ReadRecipe {
  title: string;
  note: string;
  type: 'Entrée' | 'Plat' | 'Dessert';
  diets: string[];
  tools: string[];
  time: number;
  serves: number;
  ingredients: Ingredient[];
  steps: Step[];
  /** What the model inferred rather than read on the page: shown as "deviné" in the editor. */
  guessed: { type: boolean; diets: boolean; tools: boolean; time: boolean; serves: boolean };
}

export type ReaderPhase = 'idle' | 'reading' | 'structuring' | 'done' | 'failed';

interface ReaderState {
  phase: ReaderPhase;
  /** The photos, as local file URIs. */
  pages: string[];
  /** What the OCR read: the animation shows its ingredient lines and verbs while the recipe is built. */
  text: string | null;
  recipe: ReadRecipe | null;
  error: string | null;
  job: number;
}

export const useReader = create<ReaderState>(() => ({ phase: 'idle', pages: [], text: null, recipe: null, error: null, job: 0 }));

class ReaderError extends Error {}

const MESSAGES: Record<number, string> = {
  401: 'Reconnecte-toi avec Google, puis réessaie.',
  404: 'La lecture de recettes n’est pas encore installée sur le serveur.',
  413: 'C’est trop lourd : 4 pages au plus.',
  422: 'Je n’ai pas trouvé de recette sur cette photo. Cadre toute la recette, avec un peu de lumière.',
  429: 'Tu as lu beaucoup de recettes aujourd’hui : réessaie demain.',
};

async function call<T>(body: object): Promise<T> {
  const token = await idToken();
  if (!token) throw new ReaderError('Connecte-toi avec Google pour que Wow Miam lise tes recettes.');
  let response: Response;
  try {
    response = await fetch(READER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ReaderError('Pas de connexion ? Réessaie quand tu as du réseau.');
  }
  if (response.ok) return (await response.json()) as T;
  throw new ReaderError(MESSAGES[response.status] ?? 'La lecture a échoué. Réessaie dans un instant.');
}

/** A page as the function wants it: a ~1600 px JPEG, base64. */
async function pageData(uri: string): Promise<string> {
  const rendered = await ImageManipulator.manipulate(uri).resize({ width: PAGE_WIDTH }).renderAsync();
  const saved = await rendered.saveAsync({ compress: PAGE_QUALITY, format: SaveFormat.JPEG, base64: true });
  if (!saved.base64) throw new ReaderError('Impossible de préparer la photo.');
  return saved.base64;
}

/** Starts reading `pages`; a new call replaces any reading in progress. */
export async function readRecipe(pages: string[]): Promise<void> {
  const job = useReader.getState().job + 1;
  useReader.setState({ phase: 'reading', pages, text: null, recipe: null, error: null, job });
  const current = () => useReader.getState().job === job;
  try {
    const images = await Promise.all(pages.slice(0, MAX_PAGES).map(pageData));
    const { text } = await call<{ text: string }>({ step: 'ocr', pages: images });
    if (!current()) return;
    useReader.setState({ phase: 'structuring', text });
    const { recipe } = await call<{ recipe: ReadRecipe }>({ step: 'structure', text });
    if (current()) useReader.setState({ phase: 'done', recipe });
  } catch (e) {
    if (current()) useReader.setState({ phase: 'failed', error: e instanceof ReaderError ? e.message : 'La lecture a échoué. Réessaie dans un instant.' });
  }
}

/** Forgets the current reading (and makes any reply still on its way land nowhere). */
export const resetReader = (): void => useReader.setState((s) => ({ phase: 'idle', pages: [], text: null, recipe: null, error: null, job: s.job + 1 }));

/* ------------------------------------------------------- for the animation */

const STRIP = /^[\s>#*•·–—-]+|\*+/g;
const QUANTITY_LINE = /^(\d+([.,/]\d+)?|½|¼|¾)\s*\S/;
const NUMBERED_STEP = /^\d+\s*[.)]\s/;
const VERB = /^[A-ZÀ-Ý][a-zà-ÿ]+(ez|er|ir)$/;

/**
 * Quick look at the OCR text, before the real recipe is back: lines that start with a quantity
 * ("250 g de farine" → "250 g farine") and the verbs that open steps ("Mélangez").
 */
export function previewOf(text: string): { ingredients: string[]; verbs: string[] } {
  const lines = text.split('\n').map((l) => l.replace(STRIP, '').trim()).filter(Boolean);
  const ingredients = lines
    .filter((l) => QUANTITY_LINE.test(l) && !NUMBERED_STEP.test(l) && l.length <= 48)
    .map((l) => l.replace(/\s+d(e|u|es)\s+|\s+d['’]\s?/i, ' '))
    .slice(0, 8);
  const verbs = [
    ...new Set(
      lines
        .map((l) => l.replace(NUMBERED_STEP, '').replace(/^(Étape|Etape|Step)\s*\d+\s*[:.]?\s*/i, ''))
        .filter((l) => l.length > 30)
        .map((l) => l.split(/[\s,]/)[0])
        .filter((w) => VERB.test(w)),
    ),
  ].slice(0, 6);
  return { ingredients, verbs };
}
