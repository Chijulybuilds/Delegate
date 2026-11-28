import { Router, type Request } from 'express';
import { z } from 'zod';
import type { VoiceService } from '../services/voice.js';

/** The voice assistant. Mounted behind requireUser + requireMember. */
export function voiceRoutes(voice: VoiceService) {
  const r = Router();
  const ctxOf = (req: Request) => ({ userId: req.user!.id, orgId: req.member!.orgId, role: req.member!.role });

  /** A short-lived pass for one conversation with Gemini Live (the browser connects directly). */
  r.post('/assistant/session', async (req, res) => {
    res.json(await voice.startSession(ctxOf(req)));
  });

  /** Runs an action the assistant asked for, as the signed-in person. */
  r.post('/assistant/tools/:name', async (req, res) => {
    const { args } = z.object({ args: z.record(z.string(), z.unknown()).default({}) }).parse(req.body ?? {});
    res.json(await voice.runTool(ctxOf(req), String(req.params.name), args));
  });

  return r;
}
