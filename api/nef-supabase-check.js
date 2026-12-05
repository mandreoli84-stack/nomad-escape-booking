
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "GET") {
    return res.status(405).json({
      ok: false,
      error: "METHOD_NOT_ALLOWED"
    });
  }

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;

  if (!url || !key) {
    return res.status(500).json({
      ok: false,
      error: "MISSING_SERVER_CONFIGURATION"
    });
  }

  try {
    const response = await fetch(
      `${url}/rest/v1/bookings?booking_code=eq.VB-2026-243698EA&select=booking_source,status`,
      {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`
        },
        signal: AbortSignal.timeout(10000)
      }
    );

    if (!response.ok) {
      return res.status(502).json({
        ok: false,
        error: "SUPABASE_REQUEST_FAILED",
        status: response.status
      });
    }

    const bookings = await response.json();

    return res.status(200).json({
      ok: true,
      supabase_connected: true,
      booking_found: bookings.length === 1,
      partner_confirmed:
        bookings.length === 1 &&
        bookings[0].booking_source === "business" &&
        bookings[0].status === "confirmed"
    });
  } catch {
    return res.status(502).json({
      ok: false,
      error: "SUPABASE_CONNECTION_FAILED"
    });
  }
}
