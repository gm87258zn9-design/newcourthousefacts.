// Vercel serverless function: POST /api/petition
// Sends ONE email per signature, addressed to every official on the petition page,
// via Resend's HTTP API. Reply-To is the signer so officials can answer them directly.
//
// Env vars (Vercel > Project > Settings > Environment Variables):
//   RESEND_API_KEY    required  Resend API key
//   PETITION_FROM     required  e.g. "Hampden Courthouse Facts <petition@newcourthousefacts.com>"
//   PETITION_ARCHIVE  optional  address BCC'd on every signature (campaign record / updates opt-ins)
//   PETITION_TEST_TO  optional  if set, send ONLY to this address (for testing before launch)

const RECIPIENTS = [
  // Mayor
  'dsarno@springfieldcityhall.com',
  // Springfield City Council (13)
  'twhitfield@springfieldcityhall.com',
  'jdelgado@springfieldcityhall.com',
  'jhurst@springfieldcityhall.com',
  'kwalsh@springfieldcityhall.com',
  'bsantaniello@springfieldcityhall.com',
  'mariaperezcitycouncil@gmail.com',
  'mfenton@springfieldcityhall.com',
  'melvinspeaks@msn.com',
  'malomiajane@yahoo.com',
  'lclick-bruce@springfieldcityhall.com',
  'vdavila@springfieldcityhall.com',
  'gmartin@springfieldcityhall.com',
  'zaida.govan@yahoo.com',
  // State House delegation (4 representatives, 2 senators)
  'Orlando.Ramos@mahouse.gov',
  'Carlos.Gonzalez@mahouse.gov',
  'Bud.Williams@mahouse.gov',
  'Angelo.Puppolo@mahouse.gov',
  'Adam.Gomez@masenate.gov',
  'Jacob.Oliveira@masenate.gov',
  // DCAMM project inbox
  'srjc.dcamm@mass.gov'
];

const SUBJECT = 'Build the new Springfield courthouse. Stop the delay.';
const MESSAGE =
  "I support moving forward with the Liberty Junction courthouse deal for Hampden County. " +
  "A Hampden County judge already reviewed and rejected the losing bidders' request to halt this project, " +
  "finding no legal or logical support for their central claim. State officials say this proposal saves " +
  "taxpayers $400 million or more. Every month of additional litigation risks that savings and delays a " +
  "courthouse that court employees, litigants, and residents need now. I ask you to uphold the procurement " +
  "decision, oppose further delay tactics from the unsuccessful bidders, and move forward with construction.";

// Best-effort, per-instance throttle (serverless instances are short-lived; see README).
const hits = new Map(); // key -> [timestamps]
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_IP = 5;
const MAX_PER_EMAIL = 1;

function throttled(key, max) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter(t => now - t < WINDOW_MS);
  if (list.length >= max) { hits.set(key, list); return true; }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return false;
}

const clean = (v, max) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/[<>]/g, '').trim().slice(0, max);
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }

  const { RESEND_API_KEY, PETITION_FROM, PETITION_ARCHIVE, PETITION_TEST_TO } = process.env;
  if (!RESEND_API_KEY || !PETITION_FROM) {
    return res.status(503).json({
      ok: false,
      error: 'The petition is not accepting signatures yet. Please try again later.',
      detail: 'Server not configured: set RESEND_API_KEY and PETITION_FROM.'
    });
  }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = null; } }
  if (!body || typeof body !== 'object') {
    return res.status(400).json({ ok: false, error: 'Invalid request.' });
  }

  // Honeypot and time-to-fill checks: pretend success so bots learn nothing.
  if (body.website || (typeof body.elapsedMs === 'number' && body.elapsedMs < 3000)) {
    return res.status(200).json({ ok: true });
  }

  const firstName = clean(body.firstName, 60);
  const lastName = clean(body.lastName, 60);
  const email = clean(body.email, 120).toLowerCase();
  const zip = clean(body.zip, 10);
  const town = clean(body.town, 80);
  const phone = clean(body.phone, 25);
  const updates = body.updates === true || body.updates === 'yes';

  const errors = [];
  if (!firstName || !lastName) errors.push('first and last name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.push('a valid email address');
  if (!/^\d{5}(-\d{4})?$/.test(zip)) errors.push('a 5-digit ZIP code');
  if (phone && !/^[\d\s().+-]{7,25}$/.test(phone)) errors.push('a valid phone number (or leave it blank)');
  if (/https?:|www\./i.test(firstName + lastName + town)) errors.push('names without links');
  if (errors.length) {
    return res.status(400).json({ ok: false, error: 'Please provide ' + errors.join(', ') + '.' });
  }

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (throttled('ip:' + ip, MAX_PER_IP)) {
    return res.status(429).json({ ok: false, error: 'Too many signatures from this connection. Please try again later.' });
  }
  if (throttled('email:' + email, MAX_PER_EMAIL)) {
    return res.status(409).json({ ok: false, error: 'It looks like this email address has already signed. Thank you.' });
  }

  const fullName = firstName + ' ' + lastName;
  const place = (town ? town + ', MA ' : '') + zip;

  const text =
    'Dear Mayor Sarno, Springfield City Councilors, members of the Springfield State House delegation, and DCAMM,\n\n' +
    MESSAGE + '\n\n' +
    'Sincerely,\n' + fullName + '\n' + place + '\n' + email + '\n\n' +
    '--\nThis message was signed at newcourthousefacts.com/petition. Reply to this email to reach the signer directly.';

  const html =
    '<p>Dear Mayor Sarno, Springfield City Councilors, members of the Springfield State House delegation, and DCAMM,</p>' +
    '<p>' + esc(MESSAGE) + '</p>' +
    '<p>Sincerely,<br>' + esc(fullName) + '<br>' + esc(place) + '<br>' + esc(email) + '</p>' +
    '<p style="color:#666;font-size:12px">This message was signed at newcourthousefacts.com/petition. Reply to this email to reach the signer directly.</p>';

  const payload = {
    from: PETITION_FROM,
    // One email, all officials visible in To (transparent, petition-style; Resend allows up to 50).
    to: PETITION_TEST_TO ? [PETITION_TEST_TO] : RECIPIENTS,
    reply_to: email,
    subject: SUBJECT + ' (' + fullName + ', ' + zip + ')',
    text,
    html,
    tags: [{ name: 'campaign', value: 'petition' }, { name: 'updates_opt_in', value: updates ? 'yes' : 'no' }]
  };
  if (PETITION_ARCHIVE) payload.bcc = [PETITION_ARCHIVE];

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!r.ok) {
      const detail = await r.text().catch(() => '');
      console.error('Resend error', r.status, detail.slice(0, 500));
      hits.delete('email:' + email); // let them retry
      return res.status(502).json({ ok: false, error: 'We could not send your signature right now. Please try again in a few minutes.' });
    }
    // Private signer record (phone, updates opt-in) goes ONLY to the archive, never to officials.
    if (PETITION_ARCHIVE && (phone || updates)) {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + RESEND_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: PETITION_FROM,
          to: [PETITION_ARCHIVE],
          subject: 'Petition signer record: ' + fullName,
          text: 'Name: ' + fullName + '\nEmail: ' + email + '\nTown/ZIP: ' + place +
                '\nPhone: ' + (phone || 'none') + '\nUpdates opt-in: ' + (updates ? 'yes' : 'no') +
                '\nSigned: ' + new Date().toISOString()
        })
      }).catch(e => console.error('Archive record failed', e));
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Petition send failed', err);
    hits.delete('email:' + email);
    return res.status(502).json({ ok: false, error: 'We could not send your signature right now. Please try again in a few minutes.' });
  }
};
