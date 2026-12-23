import { createContext } from 'react';

/** Repite el tutorial; `null` si el rol no tiene. */
export const VerTutorial = createContext<(() => void) | null>(null);
