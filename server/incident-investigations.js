import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

const PROJECT_ID = "swans-ops-command-centre";
const FIRESTORE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const secureTokenKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));
const encode = value => {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  if (typeof value === "object") return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)])) } };
  return { stringValue: String(value) };
};
const decode = value => {
  if (!value || typeof value !== "object") return null;
  if ("stringValue" in value) return value.stringValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return Number(value.doubleValue);
  if ("booleanValue" in value) return value.booleanValue;
  if ("nullValue" in value) return null;
  if ("arrayValue" in value) return (value.arrayValue.values || []).map(decode);
  if ("mapValue" in value) return Object.fromEntries(Object.entries(value.mapValue.fields || {}).map(([key, item]) => [key, decode(item)]));
  return null;
};
const decodeFields = fields => Object.fromEntries(Object.entries(fields || {}).map(([key, value]) => [key, decode(value)]));
const firestoreFields = value => Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)]));
const json = (res, status, body) => res.status(status).json(body);
const safeText = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";

function serviceAccount() {
  try { return JSON.parse(Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_JSON_BASE64 || "", "base64").toString("utf8")); }
  catch { return null; }
}
async function serviceAccessToken() {
  const account = serviceAccount();
  if (!account?.client_email || !account?.private_key) throw new Error("Firebase service credentials are not configured.");
  const { SignJWT, importPKCS8 } = await import("jose");
  const key = await importPKCS8(account.private_key, "RS256");
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/datastore" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" }).setIssuer(account.client_email).setSubject(account.client_email)
    .setAudience("https://oauth2.googleapis.com/token").setIssuedAt().setExpirationTime("1h").sign(key);
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
  if (!response.ok) throw new Error("Firebase service authentication failed.");
  return (await response.json()).access_token;
}
async function firestoreRequest(token, path, options = {}) {
  const response = await fetch(FIRESTORE + "/" + path, { ...options, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...(options.headers || {}) } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Secure investigation storage is temporarily unavailable.");
  return response.status === 204 ? {} : response.json();
}
async function readDoc(token, path) {
  const result = await firestoreRequest(token, path);
  return result ? { id: result.name?.split("/").at(-1), ...decodeFields(result.fields) } : null;
}
async function listDocs(token, collectionName) {
  const result = await firestoreRequest(token, collectionName + "?pageSize=1000");
  return (result?.documents || []).map(document => ({ id: document.name.split("/").at(-1), ...decodeFields(document.fields) }));
}
async function createDoc(token, collectionName, id, data) {
  await firestoreRequest(token, collectionName + "?documentId=" + encodeURIComponent(id), { method: "POST", body: JSON.stringify({ fields: firestoreFields(data) }) });
}
async function updateDoc(token, collectionName, id, data) {
  const mask = Object.keys(data).map(key => "updateMask.fieldPaths=" + encodeURIComponent(key)).join("&");
  await firestoreRequest(token, collectionName + "/" + encodeURIComponent(id) + "?" + mask, { method: "PATCH", body: JSON.stringify({ fields: firestoreFields(data) }) });
}
async function deleteField(token, collectionName, id, field) {
  const response = await fetch(FIRESTORE + "/" + collectionName + "/" + encodeURIComponent(id) + "?updateMask.fieldPaths=" + encodeURIComponent(field), { method: "PATCH", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ fields: {} }) });
  if (!response.ok) throw new Error("A public driver contact field could not be removed.");
}
async function managerFromRequest(req, token) {
  const authorization = req.headers.authorization || "";
  if (!authorization.startsWith("Bearer ")) return null;
  const verified = await jwtVerify(authorization.slice(7), secureTokenKeys, { audience: PROJECT_ID, issuer: "https://securetoken.google.com/" + PROJECT_ID });
  const uid = verified.payload.sub;
  if (typeof uid !== "string" || !uid) return null;
  const member = await readDoc(token, "ops_members/" + encodeURIComponent(uid));
  if (!member || member.status !== "active" || member.memberRole !== "lead" || String(verified.payload.email || "").toLowerCase() !== "bc@swanstravel.com") return null;
  return { ...member, uid, email: verified.payload.email || member.email || "" };
}
const tokenHash = token => createHash("sha256").update(token).digest("hex");
const validEmail = value => typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) && value.length <= 320;
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

async function sendInvite(email, name, url, title, dueAt) {
  if (!process.env.GOOGLE_MAILER_URL || !process.env.GOOGLE_MAILER_SHARED_SECRET) return { status: "not_configured" };
  const due = dueAt ? new Date(dueAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }) : "Please respond as soon as possible";
  const subject = "Swans Travel | Request for your incident response";
  const text = `Hello ${name},\n\nYou have been asked to provide your own account as part of an incident review. Please use your private link below. You will only be able to see and submit your own response.\n\n${url}\n\nRequested by Swans Travel. Please respond by: ${due}.`;
  const html = `<!doctype html><html><body style="margin:0;padding:24px 12px;background:#eef4f8;font-family:Arial,sans-serif;color:#243b4a"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;margin:auto;background:#fff;border:1px solid #dce7ef;border-radius:14px;overflow:hidden"><tr><td style="padding:24px;background:#102f46;color:#fff"><div style="font-size:11px;letter-spacing:2px;font-weight:700;color:#9de8e5">SWANS TRAVEL | OPS COMMAND CENTRE</div><h1 style="font-size:22px;margin:12px 0 0">Request for your response</h1></td></tr><tr><td style="padding:24px"><p>Hello ${escapeHtml(name)},</p><p style="line-height:1.6">You have been asked to provide your own account as part of an incident review. This is a private link. You will only be able to see and submit your own response.</p><p style="margin:24px 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#167b83;color:#fff;text-decoration:none;padding:13px 20px;border-radius:8px;font-weight:700">Open secure response form</a></p><p style="font-size:13px;color:#607586">Please respond by: ${escapeHtml(due)}. If you believe this request has reached you in error, contact your manager.</p><p style="font-size:11px;color:#8193a1">This message does not include any findings or conclusions about the incident.</p></td></tr></table></body></html>`;
  const response = await fetch(process.env.GOOGLE_MAILER_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret: process.env.GOOGLE_MAILER_SHARED_SECRET, eventKey: "incident-response-" + randomUUID(), to: [email], subject, text, html }) });
  const result = await response.json().catch(() => ({}));
  return response.ok && result.ok === true ? { status: "sent" } : { status: "failed", error: result.error || "The email service did not accept the invitation." };
}

async function managementHandler(req, res, token, manager) {
  const action = req.query.action || "list";
  if (req.method === "GET" && action === "directory") {
    const [members, drivers, savedEmails] = await Promise.all([listDocs(token, "ops_members"), listDocs(token, "ops_drivers"), listDocs(token, "ops_driver_contact_emails")]);
    const emailByDriverId = new Map(savedEmails.map(item => [item.driverId || item.id, item.email || ""]));
    // Migrate any email fields saved by the first release out of the broadly-readable driver directory.
    for (const driver of drivers) {
      if (typeof driver.email === "string" && driver.email.trim()) {
        if (validEmail(driver.email) && !validEmail(emailByDriverId.get(driver.id))) {
          await createDoc(token, "ops_driver_contact_emails", driver.id, { driverId: driver.id, email: driver.email.trim().toLowerCase(), updatedAt: Date.now(), migratedAt: Date.now() });
          emailByDriverId.set(driver.id, driver.email.trim().toLowerCase());
        }
        await deleteField(token, "ops_drivers", driver.id, "email");
      }
    }
    return json(res, 200, {
      staff: members.filter(item => item.status === "active" && item.memberRole !== "depot_supervisor").map(item => ({ id: String(item.id), name: item.displayName, email: item.email || "", type: "staff" })).sort((a, b) => a.name.localeCompare(b.name)),
      drivers: drivers.filter(item => item.active !== false).map(item => ({ id: item.id, name: item.name, email: emailByDriverId.get(item.id) || "", type: "driver" })).sort((a, b) => a.name.localeCompare(b.name)),
    });
  }
  if (req.method === "POST" && action === "save-driver-email") {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const driverId = safeText(body.driverId, 128);
    const email = safeText(body.email, 320).toLowerCase();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(driverId)) return json(res, 400, { error: "Select a valid driver." });
    if (email && !validEmail(email)) return json(res, 400, { error: "Enter a valid driver email address." });
    const driver = await readDoc(token, "ops_drivers/" + encodeURIComponent(driverId));
    if (!driver) return json(res, 404, { error: "Driver record not found." });
    const existing = await readDoc(token, "ops_driver_contact_emails/" + encodeURIComponent(driverId));
    const record = { driverId, email, updatedAt: Date.now(), updatedByUid: manager.uid };
    if (existing) await updateDoc(token, "ops_driver_contact_emails", driverId, record);
    else await createDoc(token, "ops_driver_contact_emails", driverId, record);
    // Never leave contact details in ops_drivers, which is readable by all app users.
    await deleteField(token, "ops_drivers", driverId, "email");
    return json(res, 200, { ok: true });
  }
  if (req.method === "GET" && action === "list") {
    const [investigations, responses] = await Promise.all([listDocs(token, "ops_incident_investigations"), listDocs(token, "ops_incident_responses")]);
    const joined = investigations.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(item => ({
      ...item,
      responses: responses.filter(response => response.investigationId === item.id).map(({ tokenHash: _hash, ...response }) => response),
    }));
    return json(res, 200, { investigations: joined });
  }
  if (req.method === "POST" && action === "create") {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const title = safeText(body.title, 180);
    const incidentText = safeText(body.incidentText, 8000);
    const incidentDate = safeText(body.incidentDate, 10);
    const depot = safeText(body.depot, 80);
    const incidentCategory = ["attendance","accident","vehicle","conduct","customer","safety","operational"].includes(body.incidentCategory) ? body.incidentCategory : "operational";
    const questionSets = body.questionSets && typeof body.questionSets === "object" ? body.questionSets : {};
    const cleanQuestions = type => (Array.isArray(questionSets[type]) ? questionSets[type] : []).slice(0, 12).map(item => ({ id: safeText(item?.id, 80), text: safeText(item?.text, 500) })).filter(item => item.id && item.text);
    const people = Array.isArray(body.people) ? body.people.slice(0, 20) : [];
    if (title.length < 4 || incidentText.length < 10 || !/^\d{4}-\d{2}-\d{2}$/.test(incidentDate) || !people.length) return json(res, 400, { error: "Enter an incident title, date, description and at least one person to invite." });
    const [members, drivers, savedEmails] = await Promise.all([listDocs(token, "ops_members"), listDocs(token, "ops_drivers"), listDocs(token, "ops_driver_contact_emails")]);
    const privateEmailByDriverId = new Map(savedEmails.map(item => [item.driverId || item.id, item.email || ""]));
    const investigationId = randomUUID();
    const now = Date.now();
    const investigation = { title, incidentText, incidentDate, depot, incidentCategory, status: "awaiting_responses", createdAt: now, updatedAt: now, createdByUid: manager.uid, createdByName: manager.displayName || "Operations lead", createdByEmail: manager.email || "", findings: "", outcome: "", closedAt: null };
    await createDoc(token, "ops_incident_investigations", investigationId, investigation);
    const invitations = [];
    const appUrl = ("https://" + (req.headers["x-forwarded-host"] || req.headers.host || "swans-ops-command-centre.vercel.app")).replace(/\/$/, "");
    for (const person of people) {
      const type = person.type === "driver" ? "driver" : "staff";
      const source = type === "driver" ? drivers.find(item => item.id === person.id) : members.find(item => String(item.id) === String(person.id));
      if (!source || source.status === "inactive" || source.active === false) continue;
      const name = source.displayName || source.name || "Colleague";
      const email = safeText(person.email || source.email || (type === "driver" ? privateEmailByDriverId.get(source.id) : ""), 320);
      const tokenValue = randomBytes(32).toString("base64url");
      const responseId = randomUUID();
      const dueAt = typeof body.dueAt === "number" ? body.dueAt : now + 3 * 24 * 60 * 60 * 1000;
      const responseRecord = { investigationId, questions: cleanQuestions(type), personType: type, personId: String(person.id), personName: name, recipientEmail: validEmail(email) ? email.trim().toLowerCase() : "", status: "pending", tokenHash: tokenHash(tokenValue), createdAt: now, dueAt, inviteStatus: "queued", inviteError: "", submittedAt: null, statement: "", actionsTaken: "", awareness: "", barriers: "", additionalComments: "" };
      // Persist the hashed token before sending the email so a fast click can never race the write.
      await createDoc(token, "ops_incident_responses", responseId, responseRecord);
      const invite = validEmail(email) ? await sendInvite(email, name, appUrl + "/investigation-response/" + tokenValue, title, dueAt) : { status: "missing_email" };
      await updateDoc(token, "ops_incident_responses", responseId, { inviteStatus: invite.status, inviteError: invite.error || "" });
      invitations.push({ id: responseId, personName: name, personType: type, recipientEmail: responseRecord.recipientEmail, inviteStatus: invite.status, inviteError: invite.error || "", responseUrl: appUrl + "/investigation-response/" + tokenValue });
    }
    if (!invitations.length) {
      await updateDoc(token, "ops_incident_investigations", investigationId, { status: "draft", updatedAt: Date.now() });
      return json(res, 400, { error: "None of the selected people could be matched to an active staff or driver record. No invitations were created." });
    }
    return json(res, 201, { investigation: { id: investigationId, ...investigation }, invitations });
  }
  if (req.method === "POST" && action === "add-branch") {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const investigationId = safeText(body.investigationId, 128);
    const branchTitle = safeText(body.branchTitle, 180);
    const people = Array.isArray(body.people) ? body.people.slice(0, 20) : [];
    if (!investigationId || branchTitle.length < 3 || !people.length) return json(res, 400, { error: "Choose a branch title and at least one person." });
    const parent = await readDoc(token, "ops_incident_investigations/" + encodeURIComponent(investigationId));
    if (!parent) return json(res, 404, { error: "The parent investigation could not be found." });
    if (parent.status === "closed") return json(res, 409, { error: "This investigation is closed. Reopen it before adding another branch." });
    const [members, drivers, savedEmails] = await Promise.all([listDocs(token, "ops_members"), listDocs(token, "ops_drivers"), listDocs(token, "ops_driver_contact_emails")]);
    const privateEmailByDriverId = new Map(savedEmails.map(item => [item.driverId || item.id, item.email || ""]));
    const branchId = randomUUID();
    const now = Date.now();
    const branch = { id: branchId, title: branchTitle, createdAt: now, createdByUid: manager.uid, createdByName: manager.displayName || "Operations lead" };
    const existingBranches = Array.isArray(parent.branches) ? parent.branches : [];
    const invitations = [];
    for (const person of people) {
      const type = person.type === "driver" ? "driver" : "staff";
      const source = type === "driver" ? drivers.find(item => item.id === person.id) : members.find(item => String(item.id) === String(person.id));
      if (!source || source.status === "inactive" || source.active === false) continue;
      const name = source.displayName || source.name || "Colleague";
      const email = safeText(person.email || source.email || (type === "driver" ? privateEmailByDriverId.get(source.id) : ""), 320);
      const tokenValue = randomBytes(32).toString("base64url");
      const responseId = randomUUID();
      const dueAt = typeof body.dueAt === "number" ? body.dueAt : now + 3 * 24 * 60 * 60 * 1000;
      const responseRecord = { investigationId, branchId, personType: type, personId: String(person.id), personName: name, recipientEmail: validEmail(email) ? email.trim().toLowerCase() : "", status: "pending", tokenHash: tokenHash(tokenValue), createdAt: now, dueAt, inviteStatus: "queued", inviteError: "", submittedAt: null, statement: "", actionsTaken: "", awareness: "", barriers: "", additionalComments: "" };
      await createDoc(token, "ops_incident_responses", responseId, responseRecord);
      const appUrl = ("https://" + (req.headers["x-forwarded-host"] || req.headers.host || "swans-ops-command-centre.vercel.app")).replace(/\/$/, "");
      const invite = validEmail(email) ? await sendInvite(email, name, appUrl + "/investigation-response/" + tokenValue, parent.title, dueAt) : { status: "missing_email" };
      await updateDoc(token, "ops_incident_responses", responseId, { inviteStatus: invite.status, inviteError: invite.error || "" });
      invitations.push({ id: responseId, branchId, personName: name, personType: type, recipientEmail: responseRecord.recipientEmail, inviteStatus: invite.status, inviteError: invite.error || "", responseUrl: appUrl + "/investigation-response/" + tokenValue });
    }
    if (!invitations.length) return json(res, 400, { error: "The selected person could not be matched to an active staff or driver record." });
    await updateDoc(token, "ops_incident_investigations", investigationId, { branches: [...existingBranches, branch], updatedAt: now });
    return json(res, 201, { branch, invitations });
  }
  if (req.method === "PATCH" && action === "update") {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    if (typeof body.investigationId !== "string") return json(res, 400, { error: "Select an investigation." });
    const existing = await readDoc(token, "ops_incident_investigations/" + encodeURIComponent(body.investigationId));
    if (!existing) return json(res, 404, { error: "Investigation not found." });
    const findings = safeText(body.findings, 12000);
    const outcome = safeText(body.outcome, 6000);
    const status = body.status === "closed" ? "closed" : body.status === "under_review" ? "under_review" : existing.status;
    await updateDoc(token, "ops_incident_investigations", body.investigationId, { findings, outcome, status, updatedAt: Date.now(), ...(status === "closed" ? { closedAt: Date.now(), closedByName: manager.displayName || "Operations lead" } : {}) });
    return json(res, 200, { ok: true });
  }
  return json(res, 405, { error: "Method not allowed." });
}

async function publicResponseHandler(req, res, token, tokenValue) {
  const hash = tokenHash(tokenValue);
  const responses = await listDocs(token, "ops_incident_responses");
  const record = responses.find(item => item.tokenHash === hash);
  if (!record) return json(res, 404, { error: "This response link is invalid or has expired. Please contact Swans Travel." });
  if (record.dueAt && record.dueAt < Date.now() && record.status !== "submitted") return json(res, 410, { error: "This response link has expired. Please contact Swans Travel for a new link." });
  const investigation = await readDoc(token, "ops_incident_investigations/" + encodeURIComponent(record.investigationId));
  if (!investigation) return json(res, 404, { error: "This investigation is no longer available." });
  if (req.method === "GET") {
    if (record.status === "submitted") return json(res, 200, { submitted: true, personName: record.personName, submittedAt: record.submittedAt });
    return json(res, 200, { submitted: false, personName: record.personName, personType: record.personType, branchId: record.branchId || "", branchTitle: (investigation.branches || []).find(item => item.id === record.branchId)?.title || "", title: investigation.title, incidentDate: investigation.incidentDate, incidentText: investigation.incidentText, questions: Array.isArray(record.questions) ? record.questions : [] });
  }
  if (req.method === "POST") {
    if (record.status === "submitted") return json(res, 409, { error: "Your response has already been submitted. Please contact the investigating manager if you need to add anything." });
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const statement = safeText(body.statement, 10000);
    const actionsTaken = safeText(body.actionsTaken, 5000);
    const awareness = safeText(body.awareness, 2000);
    const barriers = safeText(body.barriers, 5000);
    const additionalComments = safeText(body.additionalComments, 5000);
    const processAnswers = body.processAnswers && typeof body.processAnswers === "object" && !Array.isArray(body.processAnswers) ? Object.fromEntries(Object.entries(body.processAnswers).slice(0, 40).map(([key, value]) => [safeText(key, 80), safeText(value, 2000)])) : {};
    if (statement.length < 20) return json(res, 400, { error: "Please provide a little more detail in your account of what happened." });
    await updateDoc(token, "ops_incident_responses", record.id, { statement, actionsTaken, awareness, barriers, additionalComments, processAnswers, status: "submitted", submittedAt: Date.now(), updatedAt: Date.now() });
    return json(res, 200, { ok: true, submittedAt: Date.now() });
  }
  return json(res, 405, { error: "Method not allowed." });
}

export async function handleIncidentInvestigations(req, res) {
  if (req.method === "OPTIONS") return res.status(204).end();
  if (!["GET", "POST", "PATCH"].includes(req.method)) return json(res, 405, { error: "Method not allowed." });
  try {
    const token = await serviceAccessToken();
    const tokenValue = safeText(req.query.token, 256);
    if (tokenValue) return publicResponseHandler(req, res, token, tokenValue);
    let manager;
    try { manager = await managerFromRequest(req, token); } catch { return json(res, 401, { error: "Please sign in again with the OCS lead account." }); }
    if (!manager) return json(res, 403, { error: "Only the operations lead can access incident investigations." });
    return managementHandler(req, res, token, manager);
  } catch (error) {
    return json(res, 503, { error: error instanceof Error ? error.message : "Incident investigations are temporarily unavailable." });
  }
}
