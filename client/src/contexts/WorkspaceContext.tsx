import { firebaseAuth, firebaseConfigured, firebaseDb } from "@/lib/firebase";
import { omitUndefinedFields } from "@/lib/firestorePayload";
import { buildTaskAssignmentNotification } from "@/lib/collaboration";
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, setDoc, updateDoc, where } from "firebase/firestore";
import { createUserWithEmailAndPassword, deleteUser, onAuthStateChanged, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { activitySummary } from "@/lib/auditHistory";

type Member = { id: number; userId: string; displayName: string; email: string; jobTitle: string; memberRole: "lead" | "manager" | "coordinator" | "dispatcher" | "on_call" | "viewer" | "support" | "complaints" | "depot_supervisor"; initials: string; colour: string; status: "active" | "inactive" | "invited"; depotSlug?: string };
type Task = { id: number; workDate: string; title: string; detail: string | null; priority: "low" | "normal" | "high" | "critical"; status: "pending" | "in_progress" | "blocked" | "complete"; dueAt: number | null; assignedTeamMemberId: number | null; blockedReason: string | null; completedAt: number | null; createdAt: number; updatedAt: number };
type TaskResourceInput = { taskId: number; url: string; title: string; note?: string };
type TaskResource = { _docId: string; id: number; taskId: number; url: string; title: string; note: string | null; addedByUserId: string; addedByTeamMemberId: number; addedByName: string; createdAt: number; };
type State = Record<string, any[]>;

const emptyState: State = { members: [], tasks: [], activities: [], taskAttachments: [], templates: [], rota: [], handovers: [], issues: [], readiness: [], notes: [], chatMessages: [], notifications: [], onCallItems: [], helpRequests: [], shiftPrompts: [], presence: [], reportViews: [], auditLogs: [], drivers: [], signOns: [], attendance: [], complaints: [], vehicleFamiliarisations: [], vehicleFamiliarisationVehicles: [], driverCompliance: [], driverTrainingRecords: [] };
const leadEmail = "bc@swanstravel.com";

type WorkspaceCollection = keyof typeof collectionMap;
type WorkspaceDateWindow = { from?: string; through?: string; dates?: string[] };
type WorkspaceFilters = Partial<Record<WorkspaceCollection, WorkspaceDateWindow>>;
type WorkspaceContextValue = {
  authUser: User | null; profile: Member | null; loading: boolean; error: Error | null; state: State; refresh: () => Promise<void>;
  registerDemand: (id: string, collections: WorkspaceCollection[], filters?: WorkspaceFilters) => void; unregisterDemand: (id: string) => void;
  signIn: (email: string, password: string) => Promise<void>; signUp: (name: string, email: string, password: string) => Promise<void>; resetPassword: (email: string) => Promise<void>; logout: () => Promise<void>;
  add: (collectionName: string, value: Record<string, unknown>) => Promise<any>; sendTaskAssignmentEmail: (task: Record<string, unknown>) => Promise<{ sent: boolean; error?: string }>; patch: (collectionName: string, id: string, value: Record<string, unknown>) => Promise<void>; remove: (collectionName: string, id: string) => Promise<void>; addTaskResource: (input: TaskResourceInput) => Promise<TaskResource>; removeTaskResource: (resource: TaskResource) => Promise<void>; createTeamMember: (value: Record<string, unknown>) => Promise<any>; cancelTeamInvitation: (email: string) => Promise<void>;
};
const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

const collectionMap: Record<string, string> = { members: "ops_members", tasks: "ops_tasks", activities: "ops_task_activity", taskAttachments: "ops_task_attachments", templates: "ops_templates", rota: "ops_rota", handovers: "ops_handovers", issues: "ops_issues", readiness: "ops_readiness", notes: "ops_performance_notes", chatMessages: "ops_chat_messages", notifications: "ops_notifications", onCallItems: "ops_on_call_items", helpRequests: "ops_help_requests", shiftPrompts: "ops_shift_prompts", presence: "ops_presence", reportViews: "ops_report_views", auditLogs: "ops_audit_logs", drivers: "ops_drivers", signOns: "ops_driver_sign_ons", attendance: "ops_driver_attendance", complaints: "ops_issues", vehicleFamiliarisations: "ops_vehicle_familiarisations", vehicleFamiliarisationVehicles: "ops_vehicle_familiarisation_vehicles", driverCompliance: "ops_driver_compliance", driverTrainingRecords: "ops_driver_training_records" };
const firestoreDiagnosticActive = new Set<string>();
const logFirestoreDiagnostic = (event: string, details: Record<string, unknown>) => {
  if (typeof window === "undefined") return;
  // Keep the payload as text so remote browser log viewers preserve the audit
  // fields instead of collapsing them to an opaque "Object" entry.
  console.info("[Firestore read audit]", JSON.stringify({ time: new Date().toISOString(), page: window.location.pathname, event, activeListeners: firestoreDiagnosticActive.size, ...details }));
};
export function trackFirestoreListener(collectionName: string) {
  if (typeof window === "undefined") return () => undefined;
  const key = `${window.location.pathname}:${collectionName}`;
  firestoreDiagnosticActive.add(key);
  logFirestoreDiagnostic("listener-attached", { collection: collectionName });
  return () => {
    if (firestoreDiagnosticActive.delete(key)) logFirestoreDiagnostic("listener-detached", { collection: collectionName });
  };
}
export function logFirestoreSnapshot(event: "initial-snapshot" | "snapshot-update", collectionName: string, snapshot: { size: number; docChanges: () => Array<{ type: string }> }) {
  const changes = snapshot.docChanges();
  logFirestoreDiagnostic(event, {
    collection: collectionName,
    documentsInSnapshot: snapshot.size,
    changedDocuments: changes.length,
    added: changes.filter(change => change.type === "added").length,
    modified: changes.filter(change => change.type === "modified").length,
    removed: changes.filter(change => change.type === "removed").length,
  });
}
const safeArray = (value: any) => Array.isArray(value) ? value : [];
const now = () => Date.now();
const numericId = () => Date.now() + Math.floor(Math.random() * 1_000);
const isAllowedTaskResourceUrl = (value: string) => {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "1drv.ms" || host === "onedrive.live.com" || host === "sharepoint.com" || host.endsWith(".sharepoint.com") || host.endsWith(".onedrive.com");
  } catch {
    return false;
  }
};
const asMember = (value: unknown) => value as Member;

async function ensureMemberProfile(database: NonNullable<typeof firebaseDb>, user: User, name = ""): Promise<Member | null> {
  const email = user.email?.trim().toLowerCase();
  if (!email) return null;

  const memberRef = doc(database, "ops_members", user.uid);
  try {
    const existing = await getDoc(memberRef);
    if (existing.exists()) return { userId: user.uid, ...existing.data() } as Member;
  } catch (reason) {
    const code = typeof reason === "object" && reason !== null && "code" in reason ? String(reason.code) : "";
    if (code !== "permission-denied" && code !== "firestore/permission-denied") throw reason;
    // Firestore rules deny reading a not-yet-created member profile. Check the invitation before creating it.
  }

  const invitationSnapshot = email === leadEmail ? null : await getDoc(doc(database, "ops_invites", email));
  const invited = invitationSnapshot?.exists() ? invitationSnapshot.data() : null;
  if (email !== leadEmail && !invited) return null;

  const displayName = invited?.displayName || user.displayName || name.trim() || email.split("@")[0];
  const memberProfile: Member = {
    id: invited?.id || now(),
    userId: user.uid,
    displayName,
    email,
    jobTitle: invited?.jobTitle || "Operations Lead",
    memberRole: email === leadEmail ? "lead" : invited?.memberRole || "support",
    initials: invited?.initials || displayName.split(" ").map(part => part[0]).join("").slice(0, 3).toUpperCase(),
    colour: invited?.colour || "#1D5C63",
    status: "active",
    ...(invited?.depotSlug ? { depotSlug: invited.depotSlug } : {}),
  };

  await setDoc(memberRef, { ...memberProfile, createdAt: now(), updatedAt: now() });
  return memberProfile;
}

async function queueTaskAssignmentEmail(authUser: User | null, task: Record<string, unknown>): Promise<{ sent: boolean; error?: string }> {
  const recipientEmail = typeof task.assignedEmail === "string" ? task.assignedEmail.trim() : "";
  const taskTitle = typeof task.title === "string" ? task.title : "";
  if (!authUser) return { sent: false, error: "You are not signed in to the email service." };
  if (!recipientEmail || !taskTitle) return { sent: false, error: "The task is missing its assigned email address or title." };
  try {
    const idToken = await authUser.getIdToken();
    const response = await fetch("/api/task-assignment-email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ recipientEmail, taskTitle, detail: typeof task.detail === "string" ? task.detail : "", dueAt: typeof task.dueAt === "number" ? task.dueAt : null }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.emailStatus !== "sent") return { sent: false, error: result.error || `Email service returned ${response.status}.` };
    return { sent: true };
  } catch (error) {
    return { sent: false, error: error instanceof Error ? error.message : "The email service could not be reached." };
  }
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [authUser, setAuthUser] = useState<User | null>(null); const [profile, setProfile] = useState<Member | null>(null); const [state, setState] = useState<State>(emptyState); const [memberProfiles, setMemberProfiles] = useState<Member[]>([]); const [invitations, setInvitations] = useState<Member[]>([]); const [demands, setDemands] = useState<Record<string, { collections: WorkspaceCollection[]; filters: WorkspaceFilters }>>({}); const [loading, setLoading] = useState(true); const [error, setError] = useState<Error | null>(null); const signedInAuditUid = useRef<string | null>(null); const activeSubscriptions = useRef(new Map<string, { unsubscribe: () => void; keys: WorkspaceCollection[]; rows: any[]; filterKey: string }>());
  const registerDemand = useCallback((id: string, collections: WorkspaceCollection[], filters: WorkspaceFilters = {}) => setDemands(current => { const normalized = Array.from(new Set(collections)).sort(); const filterKey = JSON.stringify(filters); const existing = current[id]; return existing?.collections.join(",") === normalized.join(",") && JSON.stringify(existing.filters) === filterKey ? current : { ...current, [id]: { collections: normalized, filters } }; }), []);
  const unregisterDemand = useCallback((id: string) => setDemands(current => { if (!(id in current)) return current; const next = { ...current }; delete next[id]; return next; }), []);
  const activeKeys = useMemo(() => Array.from(new Set(Object.values(demands).flatMap(demand => demand.collections))).filter(key => (key !== "reportViews" && key !== "auditLogs") || profile?.memberRole === "lead").sort(), [demands, profile?.memberRole]);
  const activeFilters = useMemo(() => Object.fromEntries(Object.values(demands).flatMap(demand => Object.entries(demand.filters))), [demands]);
  const activeKeysSignature = useMemo(() => JSON.stringify({ keys: activeKeys, filters: activeFilters }), [activeKeys, activeFilters]);
  const workspaceState = useMemo(() => { const members = [...memberProfiles, ...invitations.filter(invitation => !memberProfiles.some(member => member.email === invitation.email))]; return { ...state, members }; }, [state, memberProfiles, invitations]);
  const refresh = useCallback(async () => {
    const database = firebaseDb;
    if (!database || !authUser) return;
    if (!activeKeys.length) {
      try {
        const snapshot = await getDoc(doc(database, "ops_members", authUser.uid));
        setProfile(snapshot.exists() ? { userId: authUser.uid, ...snapshot.data() } as Member : null);
        setError(null);
      } catch (reason) {
        setError(reason instanceof Error ? reason : new Error("Unable to reload your operations profile."));
      }
      return;
    }
    const grouped = new Map<string, { keys: WorkspaceCollection[]; filter?: WorkspaceDateWindow }>();
    for (const key of activeKeys) {
      const name = collectionMap[key];
      const current = grouped.get(name) || { keys: [] };
      current.keys.push(key);
      current.filter = activeFilters[key] || current.filter;
      grouped.set(name, current);
    }
    const pairs = await Promise.all(Array.from(grouped.entries()).map(async ([name, group]) => {
      const { keys, filter } = group;
      const baseCollection = collection(database, name);
      const source = name === "ops_notifications"
        ? query(baseCollection, where("recipientEmail", "==", profile?.email || authUser.email || ""), orderBy("createdAt", "desc"), limit(30))
        : filter?.dates
          ? query(baseCollection, where("workDate", "in", filter.dates))
          : filter?.from && filter.through
            ? query(baseCollection, where("workDate", ">=", filter.from), where("workDate", "<=", filter.through))
          : baseCollection;
      const rows: any[] = (await getDocs(source)).docs.map(snapshot => ({ _docId: snapshot.id, ...snapshot.data() }));
      return [keys, rows] as const;
    }));
    setMemberProfiles(pairs.find(([keys]) => keys.includes("members"))?.[1].map(asMember) || []);
    setState(current => {
      const next = { ...current };
      for (const [keys, rows] of pairs) for (const key of keys) next[key] = key === "complaints" ? rows.filter(row => !row.isDeleted) : rows;
      return next;
    });
    setError(null);
  }, [authUser, profile?.email, activeKeysSignature]);
  useEffect(() => { const database = firebaseDb; if (!firebaseAuth || !database) { setLoading(false); return; } return onAuthStateChanged(firebaseAuth, async user => { setAuthUser(user); setProfile(null); setState(emptyState); setMemberProfiles([]); setInvitations([]); setError(null); if (!user) { signedInAuditUid.current = null; setLoading(false); return; } try { const snapshot = await getDoc(doc(database, "ops_members", user.uid)); if (snapshot.exists()) { const memberProfile = { userId: user.uid, ...snapshot.data() } as Member; setProfile(memberProfile); if (signedInAuditUid.current !== user.uid) { signedInAuditUid.current = user.uid; void addDoc(collection(database, "ops_audit_logs"), { actorUserId: user.uid, actorName: memberProfile.displayName, actorInitials: memberProfile.initials, actorColour: memberProfile.colour, action: "signed_in", targetType: "session", summary: "Signed in to the Command Centre.", createdAt: now() }); } } setLoading(false); } catch (reason) { setError(reason instanceof Error ? reason : new Error("Unable to load your operations profile.")); setLoading(false); } }); }, []);
  // Keep listeners for collections shared between routes alive. The previous
  // implementation tore down every listener whenever the route changed, then
  // re-read all shared collections (members, presence, notifications, etc.).
  useEffect(() => () => {
    for (const [name, subscription] of Array.from(activeSubscriptions.current.entries())) { subscription.unsubscribe(); firestoreDiagnosticActive.delete(name); logFirestoreDiagnostic("listener-detached", { collection: name, reason: "workspace-reset" }); }
    activeSubscriptions.current.clear();
  }, [authUser, profile]);
  useEffect(() => {
    const database = firebaseDb;
    if (!database || !authUser || !profile) return;
    const requested = new Set(activeKeys);
    setError(null);
    setState(current => Object.fromEntries(Object.entries(current).map(([key, rows]) => [key, requested.has(key as WorkspaceCollection) ? rows : emptyState[key]])) as State);
    if (!requested.has("members")) setMemberProfiles([]);

    const grouped = new Map<string, { keys: WorkspaceCollection[]; filter?: WorkspaceDateWindow }>();
    for (const key of activeKeys) {
      const name = collectionMap[key];
      const current = grouped.get(name) || { keys: [] };
      current.keys.push(key);
      current.filter = activeFilters[key] || current.filter;
      grouped.set(name, current);
    }

    // Remove only collections no longer needed by the active route.
    for (const [name, subscription] of Array.from(activeSubscriptions.current.entries())) {
      const nextGroup = grouped.get(name);
      const nextFilterKey = JSON.stringify(nextGroup?.filter || null);
      if (!nextGroup || subscription.filterKey !== nextFilterKey) {
        subscription.unsubscribe();
        firestoreDiagnosticActive.delete(name);
        logFirestoreDiagnostic("listener-detached", { collection: name, reason: nextGroup ? "query-window-changed" : undefined });
        activeSubscriptions.current.delete(name);
      }
    }

    // Add only newly requested collections. Existing listeners are retained,
    // and their key mapping is refreshed without another Firestore read.
    for (const [name, group] of Array.from(grouped.entries())) {
      const { keys, filter } = group;
      const filterKey = JSON.stringify(filter || null);
      const existing = activeSubscriptions.current.get(name);
      if (existing) {
        existing.keys = keys;
        // A shared Firestore collection can back more than one workspace key
        // (for example, issues and complaints). Reuse its cached snapshot when
        // the active route changes, otherwise the newly requested key can stay
        // empty until Firestore emits another change.
        setState(current => {
          const next = { ...current };
          for (const key of keys) next[key] = key === "complaints" ? existing.rows.filter(row => !row.isDeleted) : existing.rows;
          return next;
        });
        if (keys.includes("members")) setMemberProfiles(existing.rows.map(asMember));
        continue;
      }
      const baseCollection = collection(database, name);
      const source = name === "ops_notifications"
        ? query(baseCollection, where("recipientEmail", "==", profile.email), orderBy("createdAt", "desc"), limit(30))
        : filter?.dates
          ? query(baseCollection, where("workDate", "in", filter.dates))
          : filter?.from && filter.through
            ? query(baseCollection, where("workDate", ">=", filter.from), where("workDate", "<=", filter.through))
          : baseCollection;
      firestoreDiagnosticActive.add(name);
      logFirestoreDiagnostic("listener-attached", { collection: name, queryWindow: filter || null });
      let firstSnapshot = true;
      const unsubscribe = onSnapshot(source, snapshot => {
        const changes = snapshot.docChanges();
        logFirestoreDiagnostic(firstSnapshot ? "initial-snapshot" : "snapshot-update", {
          collection: name,
          queryWindow: filter || null,
          documentsInSnapshot: snapshot.size,
          changedDocuments: changes.length,
          added: changes.filter(change => change.type === "added").length,
          modified: changes.filter(change => change.type === "modified").length,
          removed: changes.filter(change => change.type === "removed").length,
        });
        firstSnapshot = false;
        const rows: any[] = snapshot.docs.map(item => ({ _docId: item.id, ...item.data() }));
        const subscription = activeSubscriptions.current.get(name);
        if (subscription) subscription.rows = rows;
        const currentKeys = subscription?.keys || keys;
        if (currentKeys.includes("members")) setMemberProfiles(rows.map(asMember));
        setState(current => {
          const next = { ...current };
          for (const key of currentKeys) next[key] = key === "complaints" ? rows.filter(item => !item.isDeleted) : rows;
          return next;
        });
      }, reason => setError(reason instanceof Error ? reason : new Error("Unable to load workspace data.")));
      activeSubscriptions.current.set(name, { unsubscribe, keys, filterKey, rows: [] });
    }
  }, [authUser, profile, activeKeysSignature]);
  useEffect(() => {
    const database = firebaseDb;
    if (!database || profile?.memberRole !== "lead" || !activeKeys.includes("members")) { setInvitations([]); return; }
    return onSnapshot(collection(database, "ops_invites"), snapshot => setInvitations(snapshot.docs.map(item => asMember({ _docId: item.id, userId: "", ...item.data(), status: "invited" }))), reason => setError(reason instanceof Error ? reason : new Error("Unable to load invited team profiles.")));
  }, [profile?.memberRole, activeKeys.includes("members")]);
  useEffect(() => { const database = firebaseDb; if (!database || !authUser || !profile) return; const updatePresence = () => { if (document.visibilityState === "visible") void setDoc(doc(database, "ops_presence", authUser.uid), { userId: authUser.uid, teamMemberId: profile.id, displayName: profile.displayName, initials: profile.initials, colour: profile.colour, lastActiveAt: now() }, { merge: true }); }; updatePresence(); const interval = window.setInterval(updatePresence, 60_000); document.addEventListener("visibilitychange", updatePresence); return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", updatePresence); }; }, [authUser, profile]);
  const signIn = useCallback(async (email: string, password: string) => {
    if (!firebaseAuth || !firebaseDb) throw new Error("Firebase is not configured yet.");
    const credential = await signInWithEmailAndPassword(firebaseAuth, email.trim().toLowerCase(), password);
    const memberProfile = await ensureMemberProfile(firebaseDb, credential.user);
    if (!memberProfile) {
      await signOut(firebaseAuth);
      throw new Error("Your work email has not been invited yet. Ask the operations lead to add you to the team directory first.");
    }
    setProfile(memberProfile);
  }, []);
  const signUp = useCallback(async (name: string, email: string, password: string) => {
    if (!firebaseAuth || !firebaseDb) throw new Error("Firebase is not configured yet.");
    const normalized = email.trim().toLowerCase();
    if (!normalized.endsWith("@swanstravel.com")) throw new Error("This workspace is restricted to approved Swans Travel work-email accounts.");

    const credential = await createUserWithEmailAndPassword(firebaseAuth, normalized, password);
    let memberProfileCreated = false;
    try {
      const memberProfile = await ensureMemberProfile(firebaseDb, credential.user, name);
      if (!memberProfile) throw new Error("Your work email has not been invited yet. Ask the operations lead to add you to the team directory first, then try again.");
      memberProfileCreated = true;
      setProfile(memberProfile);
      await sendEmailVerification(credential.user);
    } catch (reason) {
      if (!memberProfileCreated) {
        try { await deleteUser(credential.user); } catch { /* Preserve the original error. A later sign-in can recover an invited account. */ }
      }
      throw reason;
    }
  }, []);
  const resetPassword = useCallback(async (email: string) => { if (!firebaseAuth) throw new Error("Firebase is not configured yet."); await sendPasswordResetEmail(firebaseAuth, email.trim().toLowerCase()); }, []);
  const logout = useCallback(async () => { if (firebaseAuth) await signOut(firebaseAuth); }, []);
  const writeAudit = useCallback((action: "created" | "updated" | "deleted", collectionName: string, targetId: string, value: Record<string, unknown> = {}) => { if (!firebaseDb || !authUser || !profile || !activitySummary || !collectionMap[collectionName]) return; void addDoc(collection(firebaseDb, "ops_audit_logs"), { actorUserId: authUser.uid, actorName: profile.displayName, actorInitials: profile.initials, actorColour: profile.colour, action, targetType: collectionName, targetId, summary: activitySummary(action, collectionName, value), createdAt: now() }); }, [authUser, profile]);
  const sendTaskAssignmentEmail = useCallback((task: Record<string, unknown>) => queueTaskAssignmentEmail(authUser, task), [authUser]);
  const add = useCallback(async (collectionName: string, value: Record<string, unknown>) => { if (!firebaseDb) throw new Error("Firebase is not configured yet."); const payload = omitUndefinedFields({ ...value, createdAt: now(), updatedAt: now() }); const result = await addDoc(collection(firebaseDb, collectionMap[collectionName]), payload); if (collectionName !== "auditLogs" && collectionName !== "notifications") writeAudit("created", collectionName, result.id, payload); if (collectionName === "tasks" && typeof payload.assignedEmail === "string" && payload.assignedEmail) { try { const createdAt = now(); await addDoc(collection(firebaseDb, collectionMap.notifications), buildTaskAssignmentNotification({ id: typeof payload.id === "number" ? payload.id : null, assignedEmail: payload.assignedEmail, title: String(payload.title || "A new task") }, numericId(), createdAt)); } finally { void queueTaskAssignmentEmail(authUser, payload); } } return { _docId: result.id, ...payload }; }, [authUser, writeAudit]);
  const patch = useCallback(async (collectionName: string, id: string, value: Record<string, unknown>) => { if (!firebaseDb) throw new Error("Firebase is not configured yet."); const changes = omitUndefinedFields({ ...value, updatedAt: now() }); await updateDoc(doc(firebaseDb, collectionMap[collectionName], id), changes); if (collectionName !== "auditLogs" && collectionName !== "notifications" && collectionName !== "presence") writeAudit("updated", collectionName, id, changes); if (collectionName === "members" && id === authUser?.uid) setProfile(current => current ? { ...current, ...changes } as Member : current); }, [authUser, writeAudit]);
  const remove = useCallback(async (collectionName: string, id: string) => { if (!firebaseDb) throw new Error("Firebase is not configured yet."); await deleteDoc(doc(firebaseDb, collectionMap[collectionName], id)); if (collectionName !== "auditLogs" && collectionName !== "notifications") writeAudit("deleted", collectionName, id); }, [writeAudit]);
  const addTaskResource = useCallback(async ({ taskId, url, title, note }: TaskResourceInput) => {
    if (!firebaseDb || !authUser || !profile) throw new Error("You must be signed in to add a resource link.");
    const normalizedUrl = url.trim();
    const normalizedTitle = title.trim();
    if (!isAllowedTaskResourceUrl(normalizedUrl)) throw new Error("Use a secure SharePoint or OneDrive link.");
    if (!normalizedTitle) throw new Error("Give the resource a clear title.");
    const payload = { id: numericId(), taskId, url: normalizedUrl, title: normalizedTitle, note: note?.trim() || null, addedByUserId: authUser.uid, addedByTeamMemberId: profile.id, addedByName: profile.displayName };
    const created = await addDoc(collection(firebaseDb, collectionMap.taskAttachments), { ...payload, createdAt: now(), updatedAt: now() });
    writeAudit("created", "taskAttachments", created.id, payload);
    return { _docId: created.id, ...payload, createdAt: now() } as TaskResource;
  }, [authUser, profile, writeAudit]);
  const removeTaskResource = useCallback(async (resource: TaskResource) => {
    if (!firebaseDb || !profile || !["lead", "manager"].includes(profile.memberRole)) throw new Error("Only an operations manager can remove task resource links.");
    await deleteDoc(doc(firebaseDb, collectionMap.taskAttachments, resource._docId));
    writeAudit("deleted", "taskAttachments", resource._docId, { taskId: resource.taskId, title: resource.title, url: resource.url });
  }, [profile, writeAudit]);
  const createTeamMember = useCallback(async (value: Record<string, unknown>) => {
    if (!firebaseDb || !firebaseAuth || !authUser || !profile || profile.memberRole !== "lead") throw new Error("Only the operations lead can invite a team member.");
    const email = String(value.email || "").trim().toLowerCase();
    const displayName = String(value.displayName || "").trim();
    if (!email.endsWith("@swanstravel.com")) throw new Error("Use the colleague’s Swans Travel work email.");
    if (!displayName) throw new Error("Enter the team member’s full name.");
    const existingMember = memberProfiles.find(member => member.email.toLowerCase() === email);
    if (existingMember?.status === "active") throw new Error("This email already belongs to an active team member.");
    const memberId = existingMember?.id || numericId();
    const invitation: Member & { createdAt: number; createdBy: string; depotSlug?: string } = { id: memberId, userId: "", email, displayName, jobTitle: String(value.jobTitle || "Team member"), memberRole: value.memberRole as Member["memberRole"], initials: String(value.initials || displayName.split(" ").map(part => part[0]).join("").slice(0, 3).toUpperCase()), colour: String(value.colour || "#1D5C63"), status: "invited", ...(value.depotSlug ? { depotSlug: String(value.depotSlug) } : {}), createdAt: now(), createdBy: profile.userId };
    await setDoc(doc(firebaseDb, "ops_invites", email), invitation);
    try {
      const idToken = await authUser.getIdToken();
      const response = await fetch("/api/task-assignment-email", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` }, body: JSON.stringify({ action: "invite", recipientEmail: email, recipientName: displayName, roleLabel: String(value.roleLabel || value.memberRole || "Team member") }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.emailStatus !== "sent") throw new Error(result.error || `Invitation email could not be sent (HTTP ${response.status}).`);
    } catch (error) {
      if (!existingMember) await deleteDoc(doc(firebaseDb, "ops_invites", email)).catch(() => undefined);
      throw error;
    }
    writeAudit("created", "members", email, invitation);
    setInvitations(current => [...current.filter(member => member.email !== email), invitation]);
    return invitation;
  }, [authUser, memberProfiles, profile, writeAudit]);
  const cancelTeamInvitation = useCallback(async (email: string) => { if (!firebaseDb || profile?.memberRole !== "lead") throw new Error("Only the operations lead can cancel an invitation."); await deleteDoc(doc(firebaseDb, "ops_invites", email)); writeAudit("deleted", "members", email, { email }); setInvitations(current => current.filter(member => member.email !== email)); }, [profile, writeAudit]);
  const value = useMemo(() => ({ authUser, profile, loading, error, state: workspaceState, refresh, registerDemand, unregisterDemand, signIn, signUp, resetPassword, logout, add, sendTaskAssignmentEmail, patch, remove, addTaskResource, removeTaskResource, createTeamMember, cancelTeamInvitation }), [authUser, profile, loading, error, workspaceState, refresh, registerDemand, unregisterDemand, signIn, signUp, resetPassword, logout, add, patch, remove, addTaskResource, removeTaskResource, createTeamMember, cancelTeamInvitation]); return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}
export function useWorkspace(collections: WorkspaceCollection[] = [], filters: WorkspaceFilters = {}) { const context = useContext(WorkspaceContext); const demandId = useId(); const collectionsSignature = Array.from(new Set(collections)).sort().join(","); const filtersSignature = JSON.stringify(filters); const registerDemand = context?.registerDemand; const unregisterDemand = context?.unregisterDemand; useEffect(() => { const requested = collectionsSignature ? collectionsSignature.split(",") as WorkspaceCollection[] : []; registerDemand?.(demandId, requested, JSON.parse(filtersSignature)); return () => unregisterDemand?.(demandId); }, [registerDemand, unregisterDemand, demandId, collectionsSignature, filtersSignature]); if (!context) throw new Error("WorkspaceProvider is missing."); return context; }
export function requireLead(profile: Member | null) { if (!profile || profile.memberRole !== "lead") throw new Error("Only the operations lead can perform that action."); }
export function requireOperationsManager(profile: Member | null) { if (!profile || !["lead", "manager"].includes(profile.memberRole)) throw new Error("Only an operations lead or manager can perform that action."); }
export function hydrateMember(state: State, memberId?: number | null) { return state.members.find(member => member.id === memberId) ?? null; }
