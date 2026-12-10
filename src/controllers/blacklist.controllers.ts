import { Request, Response } from 'express';
import { normalizeBdPhone, BD_PHONE_MESSAGE, cleanString } from '../utils/validate';
import { addToBlacklist, listBlacklist, removeFromBlacklist } from '../utils/blacklist';
import { serverError } from '../utils/errors';

export const getBlacklist = async (_req: Request, res: Response) => {
  try {
    const data = await listBlacklist();
    return res.status(200).json({ success: true, count: data.length, data });
  } catch (e) { return serverError(res, e); }
};

export const createBlacklistEntry = async (req: Request, res: Response) => {
  try {
    const phone = normalizeBdPhone(req.body?.phone);
    if (!phone) return res.status(400).json({ success: false, message: BD_PHONE_MESSAGE });
    const reason = req.body?.reason ? cleanString(req.body.reason, 200) : null;
    const entry = await addToBlacklist(phone, reason, (req as any).user?.email ?? 'admin');
    return res.status(201).json({ success: true, message: `${phone} blacklist-e add hoyeche.`, data: entry });
  } catch (e) { return serverError(res, e); }
};

export const deleteBlacklistEntry = async (req: Request, res: Response) => {
  try {
    const ok = await removeFromBlacklist(String(req.params['id']));
    if (!ok) return res.status(404).json({ success: false, message: 'Blacklist entry not found.' });
    return res.status(200).json({ success: true, message: 'Number blacklist theke sorano hoyeche.' });
  } catch (e) { return serverError(res, e); }
};
