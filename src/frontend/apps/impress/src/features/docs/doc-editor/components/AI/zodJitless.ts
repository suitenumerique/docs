/**
 * The AI SDK validates with zod, which probes `new Function` when it builds its
 * first schema: the Content-Security-Policy of the pages refuses it and reports
 * a violation on every document. `jitless` skips the probe, so this module must
 * be evaluated before the AI modules: import it first.
 */
import { config } from 'zod/v4/core';

config({ jitless: true });
