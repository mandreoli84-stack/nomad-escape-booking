// Temporary PDF rendering test. Fictional data only; no Supabase, Telegram or writes.
import { renderBookingConfirmed, renderGuestReceipt } from '../lib/partner-pdf-generator.js';

const sample = Object.freeze({
  booking_code: 'VB-TEST-00000001',
  guest_name: 'Example Guest',
  whatsapp: '+34 600 000 000',
  tour: 'Sotavento Experience',
  starts_at: '2026-12-05T09:30:00Z',
  passengers: 2,
  pickup_location: 'Example Pickup',
  partner_name: 'Example Partner',
  tour_total: 138,
  deposit_paid: 27,
  remaining_balance: 111
});

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'METHOD_NOT_ALLOWED' });
  }
  const kind = req.query?.type;
  if (kind !== 'confirmed' && kind !== 'receipt') {
    return res.status(400).json({ ok: false, error: 'TYPE_MUST_BE_CONFIRMED_OR_RECEIPT' });
  }
  try {
    const pdf = kind === 'confirmed'
      ? await renderBookingConfirmed(sample)
      : await renderGuestReceipt(sample);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="nef-${kind}-test.pdf"`);
    return res.status(200).send(pdf);
  } catch (error) {
    console.error('PDF preview failed:', error);
    return res.status(500).json({ ok: false, error: 'PDF_RENDER_FAILED' });
  }
}
