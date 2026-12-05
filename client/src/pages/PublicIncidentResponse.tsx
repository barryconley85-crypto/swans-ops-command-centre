import { useEffect, useState } from "react";
import { CheckCircle2, Clock3, FileText, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";

type PageData = { submitted?: boolean; personName?: string; submittedAt?: number; title?: string; incidentDate?: string; incidentText?: string };
const formatDate = (value?: string | number) => value ? new Date(typeof value === "number" ? value : value + "T12:00:00").toLocaleDateString("en-GB", { dateStyle: "long" }) : "";

export default function PublicIncidentResponse({ token }: { token: string }) {
  const [, setLocation] = useLocation();
  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statement, setStatement] = useState("");
  const [actionsTaken, setActionsTaken] = useState("");
  const [awareness, setAwareness] = useState("");
  const [barriers, setBarriers] = useState("");
  const [additionalComments, setAdditionalComments] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/driver-sign-on?scope=incident-investigations&token=" + encodeURIComponent(token))
      .then(async response => { const body = await response.json(); if (!response.ok) throw new Error(body.error || "This response link is unavailable."); return body; })
      .then(body => { if (active) { setData(body); setComplete(Boolean(body.submitted)); } })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "This response link is unavailable."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token]);

  const submit = async () => {
    if (!confirmed || statement.trim().length < 20) return;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/driver-sign-on?scope=incident-investigations&token=" + encodeURIComponent(token), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ statement, actionsTaken, awareness, barriers, additionalComments }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Your response could not be submitted.");
      setComplete(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Your response could not be submitted. Please try again."); }
    finally { setSaving(false); }
  };

  return <main className="min-h-screen bg-[#F2F6F8] px-3 py-6 sm:px-6 sm:py-10">
    <div className="mx-auto max-w-2xl overflow-hidden rounded-2xl border border-[#DCE7EF] bg-white shadow-[0_18px_50px_-30px_rgba(16,47,70,0.45)]">
      <header className="bg-[#102F46] px-5 py-6 text-white sm:px-8"><p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#9DE8E5]">Swans Travel · Ops Command Centre</p><h1 className="mt-2 text-2xl font-semibold">Incident response</h1><p className="mt-2 text-sm leading-6 text-[#C8DCE7]">A private request for your account. You will only be able to access your own response.</p></header>
      {loading ? <div className="p-10 text-center text-sm text-[#71879A]">Loading your secure response form…</div> : error && !data ? <div className="p-7"><div className="rounded-xl border border-[#F0D7D2] bg-[#FFF7F5] p-4 text-sm leading-6 text-[#965345]">{error}</div><p className="mt-4 text-xs text-[#8294A2]">If you believe this is an error, please contact the manager who sent you the invitation.</p></div> : complete || data?.submitted ? <div className="p-7 text-center sm:p-10"><div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#E8F4ED]"><CheckCircle2 className="h-7 w-7 text-[#39745D]" /></div><h2 className="mt-4 text-xl font-semibold text-[#17384F]">Response received</h2><p className="mt-2 text-sm leading-6 text-[#607586]">Thank you, {data?.personName || "your response"} has been securely submitted to the investigating manager. Your statement has been recorded with its submission time.</p>{data?.submittedAt ? <p className="mt-3 text-xs text-[#8294A2]">Submitted {new Date(data.submittedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</p> : null}<div className="mt-6 rounded-xl bg-[#F5F8FA] p-4 text-left text-xs leading-5 text-[#71879A]">This link is now closed. If you need to correct or add to your response, contact the investigating manager. Your original submission will be retained.</div></div> : data ? <div className="space-y-5 p-5 sm:p-8">
        <div className="rounded-xl border border-[#DCE7EF] bg-[#F7FAFB] p-4"><div className="flex items-center gap-2 text-[#167B83]"><FileText className="h-4 w-4" /><span className="text-[10px] font-bold uppercase tracking-wide">Incident details</span></div><h2 className="mt-2 text-base font-semibold text-[#17384F]">{data.title}</h2><p className="mt-1 text-xs text-[#8294A2]">Incident date: {formatDate(data.incidentDate)}</p><p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[#526C80]">{data.incidentText}</p></div>
        <div><h2 className="text-lg font-semibold text-[#17384F]">Your account</h2><p className="mt-1 text-xs leading-5 text-[#71879A]">Hello {data.personName}. Please provide your own recollection. Be factual and include anything you believe is relevant. This is your opportunity to explain your perspective before findings are reached.</p></div>
        <label className="block text-xs font-semibold text-[#526C80]">1. Please explain what happened, in your own words.<span className="ml-1 text-[#B8473B]">*</span><textarea value={statement} onChange={e => setStatement(e.target.value)} rows={6} placeholder="Describe what you remember, including relevant times and events…" className="mt-1.5 w-full rounded-lg border border-[#C9D9E5] p-3 text-sm font-normal text-[#243B4A] focus:border-[#2B8E91] focus:outline-none focus:ring-2 focus:ring-[#2B8E91]/15" /></label>
        <label className="block text-xs font-semibold text-[#526C80]">2. What actions did you take, and when?<textarea value={actionsTaken} onChange={e => setActionsTaken(e.target.value)} rows={3} placeholder="Include any calls, checks, notifications or other actions…" className="mt-1.5 w-full rounded-lg border border-[#C9D9E5] p-3 text-sm font-normal text-[#243B4A]" /></label>
        <label className="block text-xs font-semibold text-[#526C80]">3. Were you aware of the procedure or responsibility relevant to this incident?<textarea value={awareness} onChange={e => setAwareness(e.target.value)} rows={3} placeholder="Explain what you understood your responsibilities to be…" className="mt-1.5 w-full rounded-lg border border-[#C9D9E5] p-3 text-sm font-normal text-[#243B4A]" /></label>
        <label className="block text-xs font-semibold text-[#526C80]">4. Was anything preventing you from carrying out the expected action?<textarea value={barriers} onChange={e => setBarriers(e.target.value)} rows={3} placeholder="Include any workload, communication, system or other factors…" className="mt-1.5 w-full rounded-lg border border-[#C9D9E5] p-3 text-sm font-normal text-[#243B4A]" /></label>
        <label className="block text-xs font-semibold text-[#526C80]">5. Is there anything else you would like the investigating manager to consider?<textarea value={additionalComments} onChange={e => setAdditionalComments(e.target.value)} rows={3} placeholder="Any other relevant information…" className="mt-1.5 w-full rounded-lg border border-[#C9D9E5] p-3 text-sm font-normal text-[#243B4A]" /></label>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#DCE7EF] p-3"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[#167B83]" /><span className="text-xs leading-5 text-[#526C80]">I confirm this is my own account and that the information provided is accurate to the best of my knowledge. I understand this response will be shared with the authorised investigating manager.</span></label>
        {error ? <div className="rounded-lg border border-[#F0D7D2] bg-[#FFF7F5] p-3 text-xs text-[#965345]">{error}</div> : null}
        <Button onClick={() => void submit()} disabled={saving || !confirmed || statement.trim().length < 20} className="h-11 w-full bg-[#167B83] text-white hover:bg-[#12656C]">{saving ? "Submitting securely…" : "Submit my response"}</Button>
        <p className="flex items-start gap-2 text-[10px] leading-5 text-[#8294A2]"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />This page is private. Your response is sent directly to the secure investigation record and is not visible to other employees.</p>
      </div> : null}
    </div>
    <p className="mx-auto mt-4 flex max-w-2xl items-center justify-center gap-1.5 text-[10px] text-[#8294A2]"><Clock3 className="h-3 w-3" />Please complete your response using your own words.</p>
  </main>;
}
