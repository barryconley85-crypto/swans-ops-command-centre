const firebaseApiKey = process.env.FIREBASE_WEB_API_KEY || "AIzaSyAF6KhLk9CJvIbBjM0KHEzPO2dMAc1_OLY";
const leadEmail = "bc@swanstravel.com";
const appUrl = process.env.PUBLIC_APP_URL || "https://swans-ops-command-centre-barry-s-projects22.vercel.app";

async function verifiedLeadEmail(idToken) {
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebaseApiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  if (!response.ok) return null;
  const body = await response.json();
  return body.users?.[0]?.email?.toLowerCase() || null;
}

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));

export default async function handler(request, response) {
  if (request.method !== "POST") return response.status(405).json({ error: "Method not allowed" });
  const idToken = request.headers.authorization?.replace(/^Bearer\\s+/i, "");
  if (!idToken || await verifiedLeadEmail(idToken) !== leadEmail) return response.status(403).json({ error: "Only the operations lead can invite team members." });

  const { recipientEmail, recipientName, roleLabel } = typeof request.body === "string" ? JSON.parse(request.body) : request.body || {};
  const email = typeof recipientEmail === "string" ? recipientEmail.trim().toLowerCase() : "";
  const name = typeof recipientName === "string" ? recipientName.trim() : "";
  if (!email.endsWith("@swanstravel.com") || !name) return response.status(400).json({ error: "A team member name and Swans Travel work email are required." });
  if (!process.env.GOOGLE_MAILER_URL || !process.env.GOOGLE_MAILER_SHARED_SECRET) return response.status(503).json({ emailStatus: "not_configured", error: "The Google Apps Script mailer is not configured for this project." });

  const inviteUrl = new URL("/", appUrl);
  inviteUrl.searchParams.set("inviteEmail", email);
  inviteUrl.searchParams.set("inviteName", name);
  inviteUrl.searchParams.set("invite", "1");
  const safeName = escapeHtml(name);
  const safeRole = escapeHtml(roleLabel || "Team member");
  const subject = "Swans Travel | Invitation to Operations Command Centre";
  const text = `Hello ${name},\\n\\nYou have been invited to join the Swans Travel Operations Command Centre as ${roleLabel || "a team member"}.\\n\\nOpen this link to create your account using your Swans Travel work email and choose a password:\\n${inviteUrl.toString()}\\n\\nIf you were not expecting this invitation, please contact your manager.`;
  const html = `<!doctype html><html><body style="margin:0;padding:24px 12px;background:#eef4f8;font-family:Arial,Helvetica,sans-serif;color:#243b4a"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;margin:0 auto;background:#fff;border:1px solid #dce7ef;border-radius:14px;overflow:hidden"><tr><td style="padding:24px;background:#102f46;color:#fff"><div style="font-size:11px;letter-spacing:2px;font-weight:700;color:#9de8e5">SWANS TRAVEL | OPS COMMAND CENTRE</div><h1 style="font-size:23px;margin:12px 0 0">You’re invited</h1></td></tr><tr><td style="padding:24px"><p style="font-size:15px;line-height:1.6">Hello ${safeName},</p><p style="font-size:14px;line-height:1.7">You have been invited to join the Swans Travel Operations Command Centre.</p><p style="font-size:14px;line-height:1.7"><strong>Access:</strong> ${safeRole}</p><p style="font-size:14px;line-height:1.7">Use the button below to create your account with your Swans Travel work email and choose a password.</p><p style="margin:28px 0"><a href="${escapeHtml(inviteUrl.toString())}" style="display:inline-block;padding:13px 20px;border-radius:8px;background:#1d5c63;color:#fff;text-decoration:none;font-size:14px;font-weight:700">Accept invitation</a></p><p style="font-size:12px;line-height:1.6;color:#71879a">If you were not expecting this invitation, please contact your manager.</p></td></tr><tr><td style="padding:16px 24px;background:#f8fafc;border-top:1px solid #e5edf2;font-size:11px;color:#71879a">Swans Travel Operations Command Centre</td></tr></table></body></html>`;

  try {
    const mailResponse = await fetch(process.env.GOOGLE_MAILER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: process.env.GOOGLE_MAILER_SHARED_SECRET, eventKey: `team-invite-${email}-${Date.now()}`, to: [email], subject, text, html }),
    });
    const result = await mailResponse.json().catch(() => ({}));
    if (!mailResponse.ok || result.ok !== true) return response.status(502).json({ emailStatus: "failed", error: result.error || "The invitation email could not be sent." });
    return response.status(200).json({ emailStatus: "sent", id: result.id });
  } catch (error) {
    return response.status(502).json({ emailStatus: "failed", error: error instanceof Error ? error.message : "The invitation email service could not be reached." });
  }
}
