// Temporary, non-sensitive deployment probe for the future Partner PDF backend.
// Does not access Supabase, Telegram, bookings or secrets.
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }
  return res.status(200).json({ ok: true, service: 'nef-partner-pdf-backend', stage: 'deployment-check' });
}
