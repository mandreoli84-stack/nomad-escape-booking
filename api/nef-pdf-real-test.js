
// Temporary, server-only PDF test. Remove before launch.
import { timingSafeEqual } from 'node:crypto';
import { renderBookingConfirmed, renderGuestReceipt } from '../lib/partner-pdf-generator.js';

// Booking code supplied by the authenticated notification worker.

const jsonError = (res, status, error) =>
  res.status(status).json({ ok: false, error });

function sameSecret(a, b) {
  const left = Buffer.from(a || '', 'utf8');
  const right = Buffer.from(b || '', 'utf8');
  return left.length > 0 &&
    left.length === right.length &&
    timingSafeEqual(left, right);
}

async function selectRows(base, key, table, filters, columns) {
  const endpoint = new URL(
    `${base.replace(/\/$/, '')}/rest/v1/${table}`
  );

  for (const [field, value] of Object.entries(filters)) {
    endpoint.searchParams.set(field, `eq.${value}`);
  }

  endpoint.searchParams.set('select', columns);

  const response = await fetch(endpoint, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: 'application/json'
    },
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    throw new Error(`DATABASE_${table}_${response.status}`);
  }

  return response.json();
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return jsonError(res, 405, 'METHOD_NOT_ALLOWED');
  }

  const secret = process.env.NEF_PDF_TEST_SECRET;

  if (
    !secret ||
    !process.env.SUPABASE_URL ||
    !process.env.SUPABASE_SECRET_KEY
  ) {
    return jsonError(res, 503, 'SERVER_NOT_CONFIGURED');
  }

  if (!sameSecret(req.headers['x-nef-pdf-test-secret'], secret)) {
    return jsonError(res, 401, 'UNAUTHORIZED');
  }

  const kind = req.body?.type;
  
  const BOOKING_CODE = req.body?.booking_code;

  if (
    typeof BOOKING_CODE !== 'string' ||
    !/^(VG|VB|VGA|VP|VPGA)-[A-Z0-9-]{1,60}$/.test(BOOKING_CODE)
  ) {
    return jsonError(res, 400, 'INVALID_BOOKING_CODE');
  }
  if (kind !== 'confirmed' && kind !== 'receipt') {
    return jsonError(res, 400, 'TYPE_MUST_BE_CONFIRMED_OR_RECEIPT');
  }

  try {
    const base = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY;

    const bookings = await selectRows(
      base,
      key,
      'bookings',
      { booking_code: BOOKING_CODE },
      'booking_code,booking_source,service_type,business_service_key,starts_at,status,payment_status,customer_id,trip_id,passengers,pickup_location,business_name,price_total,deposit_amount,balance_amount'
    );

    if (
      bookings.length !== 1 ||
      !['guest', 'business', 'assisted'].includes(bookings[0].booking_source) ||
      bookings[0].status !== 'confirmed' ||
      !['paid_getnet', 'paid_cash', 'agency_agreement'].includes(bookings[0].payment_status)
    ) {
      return jsonError(res, 404, 'CONFIRMED_PAID_BOOKING_NOT_FOUND');
    }

    const b = bookings[0];

    const isPrivate =
    b.service_type === 'private' &&
    ['business', 'guest'].includes(b.booking_source);

    if (!b.customer_id || (!isPrivate && !b.trip_id)) {
      return jsonError(res, 422, 'BOOKING_RELATIONS_MISSING');
    }

    const [customers, trips] = await Promise.all([
      selectRows(
        base, key, 'customers',
        { id: b.customer_id },
        'full_name,phone'
      ),
      isPrivate
        ? Promise.resolve([])
        : selectRows(
            base, key, 'trips',
            { id: b.trip_id },
            'title,starts_at'
          )
    ]);

    if (customers.length !== 1 || (!isPrivate && trips.length !== 1)) {
      return jsonError(res, 422, 'RELATED_DATA_NOT_FOUND');
    }

    const privateTourTitle =
      b.business_service_key === 'private_4h'
        ? 'Private Experience — 4 Hours'
        : b.business_service_key === 'private_8h'
          ? 'Private Experience — 8 Hours'
          : '';

    if (isPrivate && (!privateTourTitle || !b.starts_at)) {
      return jsonError(res, 422, 'PRIVATE_BOOKING_DATA_MISSING');
    }

    const d = {
      booking_code: b.booking_code,
      guest_name: customers[0].full_name,
      whatsapp: customers[0].phone,
      tour: isPrivate ? privateTourTitle : trips[0].title,
      starts_at: isPrivate ? b.starts_at : trips[0].starts_at,  
      passengers: b.passengers,
      pickup_location: b.pickup_location,
      partner_name: b.business_name,
      tour_total: b.price_total,
      deposit_paid: b.deposit_amount,
      remaining_balance: b.balance_amount
    };

    const pdf = kind === 'confirmed'
      ? await renderBookingConfirmed(d)
      : await renderGuestReceipt(d);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="nef-${kind}-${BOOKING_CODE}.pdf"`
    );

    return res.status(200).send(pdf);

  } catch (error) {
    console.error(
      'Partner PDF test failed:',
      error?.message || 'unknown error'
    );

    return jsonError(res, 500, 'PARTNER_PDF_TEST_FAILED');
  }
}
