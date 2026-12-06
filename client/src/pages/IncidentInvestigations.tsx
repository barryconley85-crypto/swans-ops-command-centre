import { useWorkspace } from "@/contexts/WorkspaceContext";
import { firebaseAuth } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertCircle, CheckCircle2, ClipboardList, Clock3, Copy, FileText, Plus, RefreshCw, Send, ShieldCheck, Users, X } from "lucide-react";

type TailoredQuestion = { id: string; text: string };
const QUESTION_PACKS: Record<string, { driver: TailoredQuestion[]; staff: TailoredQuestion[] }> = {
attendance:{driver:[{id:"shift_notice",text:"When and how did you first become aware of the shift or duty?"},{id:"availability",text:"Had you confirmed that you were available and understood the start time and reporting location?"},{id:"absence_reason",text:"What were the circumstances that prevented you from attending or arriving on time?"},{id:"contact_attempts",text:"Who did you contact, when, and by what method to explain the situation?"},{id:"supporting_records",text:"Are there messages, call records, or other information that may help establish the timeline?"}],staff:[{id:"allocation",text:"How was the duty allocated, communicated and confirmed with the driver?"},{id:"checks",text:"What checks confirmed the driver had received and understood the duty?"},{id:"contact",text:"What contact was attempted before the duty, by whom and when?"},{id:"cover",text:"What steps were taken to arrange cover and minimise disruption?"},{id:"records",text:"Which allocation, portal, telephone or message records can verify the timeline?"}]},
accident:{driver:[{id:"journey",text:"Please describe the journey and events immediately before the incident."},{id:"conditions",text:"What were the road, weather, visibility and traffic conditions?"},{id:"manoeuvre",text:"What manoeuvre or action were you carrying out when the incident occurred?"},{id:"afterwards",text:"What actions did you take immediately afterwards, including safety and reporting?"},{id:"witnesses",text:"Were there witnesses, passengers, CCTV, photographs or other records that may assist?"}],staff:[{id:"notification",text:"When and how was the incident first reported to the company?"},{id:"response",text:"What immediate welfare, safety and operational actions were taken?"},{id:"evidence",text:"What photographs, CCTV, telematics, witness details or documents have been secured?"},{id:"reporting",text:"Were required internal and external notifications completed, and when?"},{id:"followup",text:"What further checks or actions remain outstanding?"}]},
vehicle:{driver:[{id:"defect",text:"What defect or vehicle concern did you notice, and when?"},{id:"checks",text:"What did you record during the walk-round check or while driving?"},{id:"action",text:"Did you stop, report the defect or seek advice? Explain the sequence."},{id:"handover",text:"Who did you notify and what response or instruction did you receive?"},{id:"evidence",text:"Are there photographs, defect reports or other details that may help?"}],staff:[{id:"report",text:"When was the defect first reported and how was it recorded?"},{id:"decision",text:"How was the vehicle's suitability to remain in service assessed?"},{id:"response",text:"What repair, inspection, isolation or replacement action was arranged?"},{id:"communication",text:"Who was informed, including the driver and relevant managers?"},{id:"records",text:"Which defect, maintenance and vehicle allocation records should be reviewed?"}]},
conduct:{driver:[{id:"interaction",text:"Describe the interaction from the beginning, including the words and actions you recall."},{id:"context",text:"What happened immediately before the interaction?"},{id:"response",text:"How did you respond, and what happened immediately afterwards?"},{id:"witnesses",text:"Who else was present or may have witnessed any part of the interaction?"},{id:"contextual",text:"Is there any context or information you feel should be considered?"}],staff:[{id:"observation",text:"What did you personally see or hear, and what was reported by others?"},{id:"timeline",text:"When and where did the interaction take place, and who was present?"},{id:"response",text:"What immediate steps were taken to support those involved and preserve accounts?"},{id:"evidence",text:"Are there notes, messages, CCTV or independent witnesses?"},{id:"followup",text:"What further enquiries are needed to establish the facts fairly?"}]},
customer:{driver:[{id:"service",text:"Describe the service or journey from the customer's perspective as you understood it."},{id:"interaction",text:"What was said or done during your interaction with the customer?"},{id:"circumstances",text:"Were there delays, changes, instructions or other circumstances affecting the service?"},{id:"resolution",text:"What did you do to resolve the concern or escalate it?"},{id:"evidence",text:"Are there messages, journey records or witnesses that may clarify events?"}],staff:[{id:"complaint",text:"When was the concern received, and what exactly was reported?"},{id:"checks",text:"What checks have been completed against booking, route or service records?"},{id:"driver_contact",text:"What information has been obtained from the driver and other colleagues?"},{id:"resolution",text:"What response or remedy was offered to the customer?"},{id:"records",text:"What further evidence or records should be reviewed?"}]},
safety:{driver:[{id:"hazard",text:"What hazard or unsafe condition did you identify, and where?"},{id:"risk",text:"Who or what could have been affected, and how?"},{id:"control",text:"What action did you take to make the situation safe or reduce the risk?"},{id:"reporting",text:"Who did you report it to, and when?"},{id:"prevention",text:"What would help prevent a similar event in future?"}],staff:[{id:"hazard",text:"What hazard or unsafe condition was reported or observed?"},{id:"risk",text:"How was the risk assessed and who may have been affected?"},{id:"controls",text:"What immediate controls or corrective actions were implemented?"},{id:"escalation",text:"Were appropriate managers or external parties notified?"},{id:"prevention",text:"What further actions, owners or review dates are required?"}]},
operational:{driver:[{id:"instructions",text:"What instructions or information had you received before the event?"},{id:"sequence",text:"Describe the sequence of events and decisions you made."},{id:"constraints",text:"Were there timing, route, vehicle, communication or resource issues?"},{id:"escalation",text:"Who did you contact for assistance and what guidance was given?"},{id:"records",text:"What records or other information could help verify your account?"}],staff:[{id:"process",text:"What process should have been followed, and who was responsible for each step?"},{id:"timeline",text:"Set out the actions taken and key times."},{id:"systems",text:"Were there system, communication, staffing or resource issues?"},{id:"checks",text:"What checks or escalation steps were completed?"},{id:"improvement",text:"What process or control changes may reduce recurrence?"}]}
};
const buildQuestions = (category: string, type: string): TailoredQuestion[] => QUESTION_PACKS[category]?.[type === "driver" ? "driver" : "staff"] || QUESTION_PACKS.operational[type === "driver" ? "driver" : "staff"];

type DirectoryPerson = { id: string; name: string; email: string; type: "staff" | "driver" };
type ResponseRecord = { id: string; personName: string; personType: string; recipientEmail: string; status: string; inviteStatus: string; dueAt: number; submittedAt?: number; branchId?: string; responseUrl?: string; processAnswers?: Record<string, string>; questions?: Array<{id:string;text:string}>; statement?: string; actionsTaken?: string; awareness?: string; barriers?: string; additionalComments?: string };
type InvestigationBranch = { id: string; title: string; createdAt: number; createdByName: string };
type Investigation = { id: string; title: string; incidentText: string; incidentDate: string; depot: string; status: string; createdAt: number; createdByName: string; findings?: string; outcome?: string; closedAt?: number; closedByName?: string; branches?: InvestigationBranch[]; responses: ResponseRecord[] };

const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"); };
const dateLabel = (value?: string | number) => value ? new Date(typeof value === "number" ? value : value + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "Not set";
const timeLabel = (value?: number) => value ? new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "Not submitted";
const shareText = (name: string, url: string) => `Swans Travel has asked you to provide your account for an incident investigation. Please use your private response link: ${url}`;

export default function IncidentInvestigations() {
  const { profile } = useWorkspace();
  const [investigations, setInvestigations] = useState<Investigation[]>([]);
  const [directory, setDirectory] = useState<DirectoryPerson[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [title, setTitle] = useState("");
  const [incidentDate, setIncidentDate] = useState(today());
  const [depot, setDepot] = useState("");
  const [incidentText, setIncidentText] = useState("");
  const [incidentCategory, setIncidentCategory] = useState("operational");
  const [dueDate, setDueDate] = useState(() => { const d = new Date(Date.now() + 3 * 86400000); return d.toISOString().slice(0, 10); });
  const [personId, setPersonId] = useState("");
  const [personEmail, setPersonEmail] = useState("");
  const [people, setPeople] = useState<Array<{ id: string; type: string; email: string }>>([]);
  const [findings, setFindings] = useState("");
  const [outcome, setOutcome] = useState("");
  const [updatingOutcome, setUpdatingOutcome] = useState(false);
  const [showAddBranch, setShowAddBranch] = useState(false);
  const [branchTitle, setBranchTitle] = useState("Operational investigation");
  const [branchPersonId, setBranchPersonId] = useState("");
  const [branchPersonEmail, setBranchPersonEmail] = useState("");
  const [addingBranch, setAddingBranch] = useState(false);

  const canManage = profile?.memberRole === "lead";
  const selected = investigations.find(item => item.id === selectedId) || null;
  const pendingCount = investigations.reduce((sum, item) => sum + item.responses.filter(response => response.status !== "submitted").length, 0);
  const submittedCount = investigations.reduce((sum, item) => sum + item.responses.filter(response => response.status === "submitted").length, 0);

  const authHeaders = async () => {
    const user = firebaseAuth?.currentUser;
    if (!user) throw new Error("Your OCS session has expired. Please sign in again.");
    return { Authorization: "Bearer " + await user.getIdToken() };
  };
  const load = async () => {
    setLoading(true);
    try {
      const headers = await authHeaders();
      const [listResponse, directoryResponse] = await Promise.all([
        fetch("/api/driver-sign-on?scope=incident-investigations&action=list", { headers }),
        fetch("/api/driver-sign-on?scope=incident-investigations&action=directory", { headers }),
      ]);
      const listData = await listResponse.json();
      const directoryData = await directoryResponse.json();
      if (!listResponse.ok) throw new Error(listData.error || "Investigations could not be loaded.");
      if (!directoryResponse.ok) throw new Error(directoryData.error || "The staff and driver directory could not be loaded.");
      setInvestigations(listData.investigations || []);
      setDirectory([...(directoryData.staff || []), ...(directoryData.drivers || [])]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Investigations could not be loaded.");
    } finally { setLoading(false); }
  };
  useEffect(() => { if (canManage) void load(); }, [canManage]);

  useEffect(() => {
    if (!selected) { setFindings(""); setOutcome(""); return; }
    setFindings(selected.findings || "");
    setOutcome(selected.outcome || "");
  }, [selectedId, investigations.length]);

  const availablePeople = useMemo(() => directory.filter(person => !people.some(item => item.id === person.id && item.type === person.type)), [directory, people]);
  const addPerson = () => {
    const person = directory.find(item => item.id === personId);
    if (!person) return toast.error("Choose a driver or member of staff first.");
    setPeople(current => [...current, { id: person.id, type: person.type, email: personEmail.trim() || person.email || "" }]);
    setPersonId(""); setPersonEmail("");
  };
  const removePerson = (id: string, type: string) => setPeople(current => current.filter(item => !(item.id === id && item.type === type)));

  const createInvestigation = async () => {
    if (title.trim().length < 4 || incidentText.trim().length < 10 || !people.length) return toast.error("Add a title, incident description and at least one person to invite.");
    setSaving(true);
    try {
      const headers = await authHeaders();
      const response = await fetch("/api/driver-sign-on?scope=incident-investigations&action=create", {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ title, incidentDate, depot, incidentText, incidentCategory, questionSets: { driver: buildQuestions(incidentCategory, "driver"), staff: buildQuestions(incidentCategory, "staff") }, people, dueAt: new Date(dueDate + "T17:00:00").getTime() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The investigation could not be created.");
      setInvestigations(current => [ { ...data.investigation, responses: data.invitations.map((invite: any) => ({ ...invite, status: "pending" })) }, ...current ]);
      setSelectedId(data.investigation.id);
      setShowCreate(false); setTitle(""); setIncidentText(""); setPeople([]); setDepot(""); setIncidentDate(today()); setIncidentCategory("operational");
      const sent = data.invitations.filter((item: any) => item.inviteStatus === "sent").length;
      const manual = data.invitations.filter((item: any) => item.responseUrl).length;
      toast.success("Investigation created. " + sent + " invitation(s) emailed." + (manual ? " " + manual + " link(s) need sharing manually." : ""));
    } catch (error) { toast.error(error instanceof Error ? error.message : "The investigation could not be created."); }
    finally { setSaving(false); }
  };

  const addBranch = async () => {
    if (!selected) return;
    const person = directory.find(item => item.id === branchPersonId);
    if (!person) return toast.error("Choose the person for this investigation branch.");
    if (branchTitle.trim().length < 3) return toast.error("Enter a branch title.");
    setAddingBranch(true);
    try {
      const headers = await authHeaders();
      const response = await fetch("/api/driver-sign-on?scope=incident-investigations&action=add-branch", {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          investigationId: selected.id,
          branchTitle,
          people: [{ id: person.id, type: person.type, email: branchPersonEmail.trim() || person.email || "" }],
          dueAt: new Date(dueDate + "T17:00:00").getTime(),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The investigation branch could not be created.");
      const newResponses = (data.invitations || []).map((invite: any) => ({ ...invite, status: "pending", dueAt: new Date(dueDate + "T17:00:00").getTime(), branchId: data.branch.id }));
      setInvestigations(current => current.map(item => item.id === selected.id ? { ...item, branches: [...(item.branches || []), data.branch], responses: [...item.responses, ...newResponses] } : item));
      setBranchTitle("Operational investigation"); setBranchPersonId(""); setBranchPersonEmail(""); setShowAddBranch(false);
      const sent = data.invitations.filter((item: any) => item.inviteStatus === "sent").length;
      toast.success("Investigation branch added. " + sent + " invitation(s) emailed.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "The investigation branch could not be created."); }
    finally { setAddingBranch(false); }
  };

  const exportPdf = () => {
    if (!selected) return;
    const esc = (value: unknown) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll(String.fromCharCode(34), "&quot;").replaceAll(String.fromCharCode(39), "&#39;");
    const block = (heading: string, value?: string) => value?.trim() ? "<section><h2>" + esc(heading) + "</h2><p>" + esc(value).replaceAll(String.fromCharCode(10), "<br>") + "</p></section>" : "";
    const branchTitleFor = (response: ResponseRecord) => selected.branches?.find(branch => branch.id === response.branchId)?.title || "Original incident responses";
    const responseHtml = selected.responses.map(response => "<section><h2>" + esc(branchTitleFor(response)) + " · " + esc(response.personName) + " · " + (response.personType === "driver" ? "Driver" : "Member of staff") + "</h2><p class=meta>" + (response.status === "submitted" ? "Submitted " + esc(timeLabel(response.submittedAt)) : "Awaiting response") + "</p>" + block("Their account", response.statement) + block("Actions taken", response.actionsTaken) + block("Procedure awareness", response.awareness) + block("Barriers or contributing factors", response.barriers) + block("Additional comments", response.additionalComments) + block("Tailored investigation questions and answers", (response.questions || []).map(question => question.text + "\\n" + (response.processAnswers?.[question.id] || "No answer provided")).join("\\n\\n")) + block("Additional process answers", Object.entries(response.processAnswers || {}).filter(([key]) => !(response.questions || []).some(question => question.id === key)).map(([key, value]) => key.replace(/([A-Z])/g, " $1").replace(/^./, char => char.toUpperCase()) + ": " + value).join("\\n")) + "</section>").join("");
    const html = "<!doctype html><html><head><meta name=viewport content=width=device-width,initial-scale=1><title>Incident investigation report</title><style>body{font:14px Arial,sans-serif;color:#20394b;margin:32px;line-height:1.55}header{border-bottom:3px solid #167b83;padding-bottom:18px;margin-bottom:24px}h1{font-size:25px}h2{font-size:16px;color:#167b83;margin:0 0 8px}section{border:1px solid #dce7ef;border-radius:8px;padding:14px;margin:14px 0;break-inside:avoid}p{margin:0;white-space:normal}.meta,.sub{color:#71879a;font-size:12px}@media print{body{margin:18mm}}</style></head><body><header><div class=sub>SWANS TRAVEL · OPS COMMAND CENTRE · CONFIDENTIAL</div><h1>Incident investigation report</h1><strong>" + esc(selected.status === "closed" ? "CLOSED AND SIGNED OFF" : selected.status.replace("_", " ").toUpperCase()) + "</strong><p class=sub>Incident date: " + esc(dateLabel(selected.incidentDate)) + " · Location: " + esc(selected.depot || "Not specified") + "</p><p class=sub>Prepared: " + esc(new Date().toLocaleString("en-GB")) + "</p></header><section><h2>Incident details</h2><strong>" + esc(selected.title) + "</strong><p>" + esc(selected.incidentText).replaceAll(String.fromCharCode(10), "<br>") + "</p></section><h2>Individual accounts</h2>" + (responseHtml || "<p>No individual responses recorded.</p>") + block("Management findings", selected.findings) + block("Final outcome and actions", selected.outcome) + "<section><h2>Management sign-off</h2><p>Status: " + esc(selected.status === "closed" ? "Closed" : "Not closed") + "</p><p>Signed off by: " + esc(selected.closedByName || "Not signed off") + "</p><p>Signed off at: " + esc(selected.closedAt ? timeLabel(selected.closedAt) : "Not signed off") + "</p></section><p class=sub>Confidential management record. Share only with authorised recipients.</p><script>window.onload=function(){window.print()}</script></body></html>";
    const report = window.open("", "_blank");
    if (!report) return toast.error("Allow pop-ups for OCS to export the PDF.");
    report.document.open(); report.document.write(html); report.document.close();
  };
  const saveFindings = async (close = false) => {
    if (!selected) return;
    setUpdatingOutcome(true);
    try {
      const headers = await authHeaders();
      const response = await fetch("/api/driver-sign-on?scope=incident-investigations&action=update", { method: "PATCH", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ investigationId: selected.id, findings, outcome, status: close ? "closed" : "under_review" }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The investigation could not be updated.");
      setInvestigations(current => current.map(item => item.id === selected.id ? { ...item, findings, outcome, status: close ? "closed" : "under_review", ...(close ? { closedAt: Date.now(), closedByName: profile?.displayName || "Operations lead" } : {}) } : item));
      toast.success(close ? "Investigation signed off and closed." : "Investigation findings saved.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "The investigation could not be updated."); }
    finally { setUpdatingOutcome(false); }
  };

  if (!canManage) return <div className="mx-auto max-w-3xl rounded-2xl border bg-white p-8 text-center"><ShieldCheck className="mx-auto h-8 w-8 text-[#2B8E91]" /><h1 className="mt-3 text-xl font-semibold text-[#17384F]">Restricted management area</h1><p className="mt-2 text-sm text-[#71879A]">Incident investigations are confidential and only available to the operations lead.</p></div>;

  return <div className="mx-auto max-w-[1450px] pb-12">
    <header className="relative overflow-hidden rounded-2xl bg-[#102F46] px-5 py-6 text-white shadow-sm sm:px-7">
      <div className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full border-[28px] border-[#35C9C3]/10" />
      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#9DE8E5]">Confidential management workspace</p><h1 className="mt-2 text-2xl font-semibold sm:text-3xl">Incident investigations</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-[#C8DCE7]">Establish the facts, request individual accounts and record management findings and corrective actions.</p></div>
        <Button onClick={() => setShowCreate(value => !value)} className="bg-[#35C9C3] text-[#102F46] hover:bg-[#9DE8E5]"><Plus className="mr-2 h-4 w-4" />New investigation</Button>
      </div>
    </header>
    <div className="mt-5 grid gap-3 sm:grid-cols-3">
      <div className="rounded-xl border border-[#DCE7EF] bg-white p-4"><p className="text-xs text-[#71879A]">Total investigations</p><p className="mt-1 text-2xl font-semibold text-[#17384F]">{investigations.length}</p></div>
      <div className="rounded-xl border border-[#DCE7EF] bg-white p-4"><p className="text-xs text-[#71879A]">Awaiting responses</p><p className="mt-1 text-2xl font-semibold text-[#A86231]">{pendingCount}</p></div>
      <div className="rounded-xl border border-[#DCE7EF] bg-white p-4"><p className="text-xs text-[#71879A]">Responses received</p><p className="mt-1 text-2xl font-semibold text-[#277F68]">{submittedCount}</p></div>
    </div>

    {showCreate ? <section className="mt-5 rounded-2xl border border-[#D6E4EA] bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-semibold text-[#17384F]">Raise a confidential investigation</h2><p className="mt-1 text-xs text-[#71879A]">Only the operations lead can see this record. People invited will receive access to their own response page only.</p></div><button onClick={() => setShowCreate(false)} className="rounded-lg p-2 text-[#71879A] hover:bg-[#F1F5F7]" aria-label="Close"><X className="h-4 w-4" /></button></div>
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <label className="text-xs font-semibold text-[#526C80]">Incident title<input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Driver failed to attend scheduled shift" className="mt-1.5 h-10 w-full rounded-lg border border-[#C9D9E5] px-3 text-sm font-normal text-[#243B4A]" /></label>
        <label className="text-xs font-semibold text-[#526C80]">Incident date<input type="date" value={incidentDate} onChange={e => setIncidentDate(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-[#C9D9E5] px-3 text-sm font-normal text-[#243B4A]" /></label>
        <label className="text-xs font-semibold text-[#526C80]">Depot / location<input value={depot} onChange={e => setDepot(e.target.value)} placeholder="e.g. Cheltenham" className="mt-1.5 h-10 w-full rounded-lg border border-[#C9D9E5] px-3 text-sm font-normal text-[#243B4A]" /></label>
        <label className="text-xs font-semibold text-[#526C80]">Response deadline<input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-[#C9D9E5] px-3 text-sm font-normal text-[#243B4A]" /></label>
        <label className="text-xs font-semibold text-[#526C80] md:col-span-2">Initial incident description<textarea value={incidentText} onChange={e => setIncidentText(e.target.value)} rows={4} placeholder="Describe what happened. Stick to what is currently known, you can add findings later." className="mt-1.5 w-full rounded-lg border border-[#C9D9E5] p-3 text-sm font-normal text-[#243B4A]" /></label>
        <label className="text-xs font-semibold text-[#526C80] md:col-span-2">Investigation type
          <select value={incidentCategory} onChange={e => setIncidentCategory(e.target.value)} className="mt-1.5 h-11 w-full rounded-lg border border-[#C9D9E5] bg-white px-3 text-sm font-normal text-[#243B4A]">
            <option value="operational">Operational / process failure</option><option value="attendance">Attendance / no-show</option><option value="accident">Road traffic accident</option><option value="vehicle">Vehicle defect / walk-round check</option><option value="conduct">Conduct / behaviour</option><option value="customer">Customer complaint / service issue</option><option value="safety">Health and safety / near miss</option>
          </select>
        </label>
        <div className="md:col-span-2 rounded-xl border border-[#B9DCD9] bg-[#F0F8F7] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold text-[#17384F]">Tailored question preview</h3><p className="mt-1 text-xs text-[#607586]">Questions are selected on-device from the incident type. No incident details or employee information are sent to an AI service.</p></div><Badge className="bg-[#DDF1EE] text-[#236D68]">No AI/API cost</Badge></div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2"><div className="rounded-lg bg-white p-3"><p className="text-xs font-bold text-[#167B83]">Driver questions</p><ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-5 text-[#526C80]">{buildQuestions(incidentCategory,"driver").map(q => <li key={q.id}>{q.text}</li>)}</ol></div><div className="rounded-lg bg-white p-3"><p className="text-xs font-bold text-[#167B83]">Manager / staff questions</p><ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-5 text-[#526C80]">{buildQuestions(incidentCategory,"staff").map(q => <li key={q.id}>{q.text}</li>)}</ol></div></div>
          <p className="mt-3 text-[11px] leading-5 text-[#71879A]">Questions are neutral and fact-finding, they do not assume fault or make a disciplinary decision.</p>
        </div>
      </div>
      <div className="mt-5 rounded-xl bg-[#F5F8FA] p-4">
        <h3 className="text-sm font-semibold text-[#29485E]">People asked to respond</h3><p className="mt-1 text-xs text-[#71879A]">Select from the existing staff and driver directory. Driver email addresses can be entered here if they are not already recorded.</p>
        <div className="mt-3 grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <select value={personId} onChange={e => { setPersonId(e.target.value); const found = directory.find(item => item.id === e.target.value); setPersonEmail(found?.email || ""); }} className="h-10 rounded-lg border border-[#C9D9E5] bg-white px-3 text-sm"><option value="">Choose driver or colleague…</option>{availablePeople.map(item => <option key={item.type + item.id} value={item.id}>{item.name} ({item.type === "driver" ? "Driver" : "Staff"})</option>)}</select>
          <input type="email" value={personEmail} onChange={e => setPersonEmail(e.target.value)} placeholder="Email address for secure link" className="h-10 rounded-lg border border-[#C9D9E5] bg-white px-3 text-sm" />
          <Button type="button" variant="outline" onClick={addPerson} disabled={!personId}><Plus className="mr-1 h-4 w-4" />Add person</Button>
        </div>
        {people.length ? <div className="mt-3 flex flex-wrap gap-2">{people.map(person => { const item = directory.find(row => row.id === person.id && row.type === person.type); return <div key={person.type + person.id} className="flex items-center gap-2 rounded-lg border border-[#DCE7EF] bg-white px-3 py-2 text-xs"><span className="font-semibold text-[#29485E]">{item?.name || "Selected person"}</span><span className="text-[#8294A2]">{person.email || "Email required"}</span><button onClick={() => removePerson(person.id, person.type)} aria-label="Remove person" className="text-[#9A6253]"><X className="h-3.5 w-3.5" /></button></div>; })}</div> : <p className="mt-3 text-xs text-[#8294A2]">No one added yet.</p>}
      </div>
      <div className="mt-5 flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={() => setShowCreate(false)}>Cancel</Button><Button onClick={() => void createInvestigation()} disabled={saving} className="bg-[#167B83] hover:bg-[#12656C]"><Send className="mr-2 h-4 w-4" />{saving ? "Creating…" : "Create and send invitations"}</Button></div>
    </section> : null}

    <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(300px,0.85fr)_minmax(0,1.65fr)]">
      <section className="rounded-2xl border border-[#DCE7EF] bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between"><div><h2 className="font-semibold text-[#17384F]">Investigation register</h2><p className="mt-1 text-xs text-[#71879A]">Visible only to authorised management</p></div><Button variant="ghost" size="icon" onClick={() => void load()} aria-label="Refresh"><RefreshCw className="h-4 w-4" /></Button></div>
        {loading ? <p className="py-8 text-center text-sm text-[#8294A2]">Loading confidential records…</p> : investigations.length ? <div className="space-y-2">{investigations.map(item => <button key={item.id} onClick={() => setSelectedId(item.id)} className={`w-full rounded-xl border p-3 text-left transition-colors ${selectedId === item.id ? "border-[#2B8E91] bg-[#F0F8F7]" : "border-[#E6EDF1] hover:bg-[#F8FAFB]"}`}><div className="flex items-start justify-between gap-2"><span className="text-sm font-semibold text-[#29485E]">{item.title}</span><Badge className={item.status === "closed" ? "bg-[#E8F4ED] text-[#39745D]" : "bg-[#FFF3E8] text-[#A86231]"}>{item.status === "closed" ? "Closed" : item.status === "under_review" ? "Review" : "Open"}</Badge></div><p className="mt-1 text-[11px] text-[#8294A2]">{dateLabel(item.incidentDate)}{item.depot ? " · " + item.depot : ""}</p><div className="mt-2 flex items-center justify-between text-[11px] text-[#71879A]"><span>{item.responses.filter(response => response.status === "submitted").length}/{item.responses.length} responses</span><span>{dateLabel(item.createdAt)}</span></div></button>)}</div> : <div className="py-10 text-center"><ClipboardList className="mx-auto h-8 w-8 text-[#A5B4BE]" /><p className="mt-2 text-sm font-medium text-[#526C80]">No investigations yet</p><p className="mt-1 text-xs text-[#8294A2]">Create the first record when an incident needs reviewing.</p></div>}
      </section>

      <section className="min-w-0 rounded-2xl border border-[#DCE7EF] bg-white p-4 shadow-sm sm:p-5">
        {selected ? <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div><p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#2B8E91]">Confidential investigation</p><h2 className="mt-1 text-xl font-semibold text-[#17384F]">{selected.title}</h2><p className="mt-1 text-xs text-[#71879A]">{dateLabel(selected.incidentDate)}{selected.depot ? " · " + selected.depot : ""} · Created by {selected.createdByName}</p></div><div className="flex flex-col items-start gap-1"><Badge className={selected.status === "closed" ? "w-fit bg-[#E8F4ED] text-[#39745D]" : "w-fit bg-[#FFF3E8] text-[#A86231]"}>{selected.status === "closed" ? "Closed" : selected.status.replace("_", " ")}</Badge>{selected.closedAt ? <span className="text-[10px] text-[#8294A2]">Signed off {timeLabel(selected.closedAt)} by {selected.closedByName || "Operations lead"}</span> : null}</div></div>
          <div className="mt-4 rounded-xl bg-[#F5F8FA] p-4"><h3 className="text-xs font-bold uppercase tracking-wide text-[#71879A]">Original incident description</h3><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#29485E]">{selected.incidentText}</p></div>
          <div className="mt-5"><div className="flex items-center justify-between"><h3 className="font-semibold text-[#17384F]">Individual responses</h3><span className="text-xs text-[#71879A]">{selected.responses.length} invited</span></div><div className="mt-3 space-y-3">{selected.responses.map(response => <div key={response.id} className="rounded-xl border border-[#E2EAF0] p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-[#2B8E91]">{selected.branches?.find(branch => branch.id === response.branchId)?.title || "Original incident responses"}</p><p className="text-sm font-semibold text-[#29485E]">{response.personName}</p><p className="mt-0.5 text-[11px] text-[#8294A2]">{response.personType === "driver" ? "Driver" : "Member of staff"} · {response.recipientEmail || "No email recorded"}</p></div><Badge className={response.status === "submitted" ? "bg-[#E8F4ED] text-[#39745D]" : "bg-[#FFF3E8] text-[#A86231]"}>{response.status === "submitted" ? "Response received" : "Awaiting response"}</Badge></div>
            {response.status === "submitted" ? <div className="mt-3 space-y-3 border-t border-[#E8EEF2] pt-3"><div><p className="text-[10px] font-bold uppercase tracking-wide text-[#8294A2]">Their account</p><p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-[#29485E]">{response.statement}</p></div>{response.actionsTaken ? <div><p className="text-[10px] font-bold uppercase tracking-wide text-[#8294A2]">Actions taken</p><p className="mt-1 whitespace-pre-wrap text-sm text-[#526C80]">{response.actionsTaken}</p></div> : null}{response.awareness ? <div><p className="text-[10px] font-bold uppercase tracking-wide text-[#8294A2]">Procedure awareness</p><p className="mt-1 whitespace-pre-wrap text-sm text-[#526C80]">{response.awareness}</p></div> : null}{response.barriers ? <div><p className="text-[10px] font-bold uppercase tracking-wide text-[#8294A2]">Barriers or contributing factors</p><p className="mt-1 whitespace-pre-wrap text-sm text-[#526C80]">{response.barriers}</p></div> : null}{response.additionalComments ? <div><p className="text-[10px] font-bold uppercase tracking-wide text-[#8294A2]">Additional comments</p><p className="mt-1 whitespace-pre-wrap text-sm text-[#526C80]">{response.additionalComments}</p></div> : null}{response.processAnswers && Object.keys(response.processAnswers).length ? <div><p className="text-[10px] font-bold uppercase tracking-wide text-[#8294A2]">Tailored questions and answers</p>{(response.questions || []).map(question => <div key={question.id} className="mt-2"><p className="text-xs font-semibold text-[#29485E]">{question.text}</p><p className="mt-1 whitespace-pre-wrap text-sm text-[#526C80]">{response.processAnswers?.[question.id] || "No answer provided"}</p></div>)}{Object.entries(response.processAnswers).filter(([key]) => !(response.questions || []).some(question => question.id === key)).map(([key, value]) => <p key={key} className="mt-1 text-sm text-[#526C80]"><span className="font-medium">{key.replace(/([A-Z])/g, " $1").replace(/^./, char => char.toUpperCase())}:</span> {value}</p>)}</div> : null}<p className="text-[10px] text-[#8294A2]">Submitted {timeLabel(response.submittedAt)}</p></div> : <p className="mt-2 text-xs text-[#8294A2]">Due {timeLabel(response.dueAt)}. A reminder can be sent by creating a replacement invitation if required.</p>}
            {response.responseUrl ? <div className="mt-3 flex flex-wrap gap-2"><button onClick={() => { void navigator.clipboard.writeText(response.responseUrl!).then(() => toast.success("Private response link copied.")); }} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#C9D9E5] px-3 text-xs font-semibold text-[#167B83]"><Copy className="h-3.5 w-3.5" />Copy link</button><a href={"https://wa.me/?text=" + encodeURIComponent(shareText(response.personName, response.responseUrl))} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#EAF5EE] px-3 text-xs font-semibold text-[#28734D]">Send by WhatsApp</a></div> : null}
          </div>)}</div></div>
          <div className="mt-6 rounded-xl border border-[#DCE7EF] bg-[#F8FAFB] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h3 className="font-semibold text-[#17384F]">Investigation branches</h3><p className="mt-1 text-xs text-[#71879A]">Keep each line of enquiry separate while retaining one parent incident and one final report.</p></div>
              <Button type="button" variant="outline" onClick={() => setShowAddBranch(value => !value)} disabled={selected.status === "closed"}><Plus className="mr-2 h-4 w-4" />Add investigation branch</Button>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div className="rounded-lg border border-[#DCE7EF] bg-white p-3"><p className="text-xs font-semibold text-[#29485E]">Original incident responses</p><p className="mt-1 text-[11px] text-[#71879A]">{selected.responses.filter(response => !response.branchId).length} response(s), including existing submissions</p></div>
              {(selected.branches || []).map(branch => <div key={branch.id} className="rounded-lg border border-[#DCE7EF] bg-white p-3"><p className="text-xs font-semibold text-[#29485E]">{branch.title}</p><p className="mt-1 text-[11px] text-[#71879A]">{selected.responses.filter(response => response.branchId === branch.id).map(response => response.personName).join(", ") || "No response assigned"}</p></div>)}
            </div>
            {showAddBranch ? <div className="mt-4 rounded-lg border border-[#C9D9E5] bg-white p-3">
              <h4 className="text-sm font-semibold text-[#29485E]">Create a linked investigation branch</h4>
              <p className="mt-1 text-xs text-[#71879A]">This adds a new private response to the existing incident. Existing responses, including Stephen's, remain unchanged.</p>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                <label className="text-xs font-semibold text-[#526C80]">Branch title<input value={branchTitle} onChange={e => setBranchTitle(e.target.value)} placeholder="e.g. Driver response" className="mt-1 h-10 w-full rounded-lg border border-[#C9D9E5] px-3 text-sm font-normal" /></label>
                <label className="text-xs font-semibold text-[#526C80]">Assign response to<select value={branchPersonId} onChange={e => { setBranchPersonId(e.target.value); const person = directory.find(item => item.id === e.target.value); setBranchPersonEmail(person?.email || ""); }} className="mt-1 h-10 w-full rounded-lg border border-[#C9D9E5] bg-white px-3 text-sm font-normal"><option value="">Choose staff member or driver…</option>{directory.map(person => <option key={person.type + person.id} value={person.id}>{person.name} ({person.type === "driver" ? "Driver" : "Staff"})</option>)}</select></label>
                <label className="text-xs font-semibold text-[#526C80]">Email for secure invitation<input type="email" value={branchPersonEmail} onChange={e => setBranchPersonEmail(e.target.value)} placeholder="Email address" className="mt-1 h-10 w-full rounded-lg border border-[#C9D9E5] px-3 text-sm font-normal" /></label>
              </div>
              <div className="mt-3 flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" onClick={() => setShowAddBranch(false)}>Cancel</Button><Button type="button" onClick={() => void addBranch()} disabled={addingBranch || !branchPersonId} className="bg-[#167B83] hover:bg-[#12656C]">{addingBranch ? "Adding branch…" : "Add branch and send request"}</Button></div>
            </div> : null}
          </div>
          <div className="mt-6 border-t border-[#E6EDF1] pt-5"><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-[#17384F]">Management findings and outcome</h3><Button type="button" variant="outline" onClick={exportPdf}><FileText className="mr-2 h-4 w-4" />Export / share PDF</Button></div><p className="mt-1 text-xs text-[#71879A]">Record verified facts, root cause, contributing factors and management decisions after considering all responses.</p><label className="mt-4 block text-xs font-semibold text-[#526C80]">Investigation findings<textarea rows={4} value={findings} onChange={e => setFindings(e.target.value)} placeholder="What has the investigation established? Separate confirmed facts from matters that remain unclear." className="mt-1.5 w-full rounded-lg border border-[#C9D9E5] p-3 text-sm font-normal text-[#243B4A]" /></label><label className="mt-3 block text-xs font-semibold text-[#526C80]">Final outcome and actions<textarea rows={3} value={outcome} onChange={e => setOutcome(e.target.value)} placeholder="Record the decision, corrective actions, action owners and review dates." className="mt-1.5 w-full rounded-lg border border-[#C9D9E5] p-3 text-sm font-normal text-[#243B4A]" /></label><div className="mt-4 flex flex-wrap justify-end gap-2"><Button variant="outline" onClick={() => void saveFindings(false)} disabled={updatingOutcome}>Save findings</Button><Button onClick={() => { if (window.confirm("Close this investigation? Check that all responses and actions have been considered.")) void saveFindings(true); }} disabled={updatingOutcome || selected.status === "closed"} className="bg-[#167B83] hover:bg-[#12656C]"><CheckCircle2 className="mr-2 h-4 w-4" />Sign off and close</Button></div></div>
        </> : <div className="flex min-h-[360px] flex-col items-center justify-center text-center"><FileText className="h-9 w-9 text-[#A5B4BE]" /><h3 className="mt-3 font-semibold text-[#526C80]">Select an investigation</h3><p className="mt-1 max-w-sm text-xs leading-5 text-[#8294A2]">Choose a record from the register to review statements, monitor outstanding responses and record the final management outcome.</p></div>}
      </section>
    </div>
    <p className="mt-5 flex items-start gap-2 text-[11px] leading-5 text-[#8294A2]"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />Confidentiality is enforced by the server. Only the operations lead can access the full investigation. Staff and drivers can access only their own response through a private, expiring link.</p>
  </div>;
}
