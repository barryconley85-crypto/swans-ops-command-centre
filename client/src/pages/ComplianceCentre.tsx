import { useWorkspace } from "@/contexts/WorkspaceContext";
import { firebaseAuth, firebaseDb } from "@/lib/firebase";
import { addDoc, collection, onSnapshot, query, updateDoc, doc } from "firebase/firestore";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, FileUp, Download, Search, ShieldCheck, Users, Pencil, Plus, Save, X, Mail, UserX, ExternalLink } from "lucide-react";
import { PageHeader, LoadError } from "@/components/WorkspacePrimitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import TachoCardExceptions from "@/pages/TachoCardExceptions";

type Endorsement = { offenceCode: string; points: number; offenceDate: string; expiryDate?: string; convictionDate?: string; description?: string; disqualified?: string; disqualificationEndDate?: string; createdAt?: number; };
type ComplianceRecord = {
  _docId: string; driverId?: string; driverName: string; licenceNumber?: string; licenceValidFrom?: string;
  licenceValidTo?: string; consentExpiry?: string; cpcExpiry?: string; cpcRiskGroup?: string; cpcPriority?: string; cpcBookingStatus?: string; cpcBookedCourseDate?: string; cpcCompletionDate?: string;
  tachoCardExpiry?: string; cpcApplicability?: "required" | "not-applicable"; cpcApplicabilityReason?: string; cpcApplicabilityCheckedBy?: string; cpcApplicabilityCheckedAt?: number;
  tachoApplicability?: "required" | "not-applicable"; tachoApplicabilityReason?: string; tachoApplicabilityCheckedBy?: string; tachoApplicabilityCheckedAt?: number;
  dbsDate?: string; trainingExpiry?: string; endorsements?: Endorsement[];
  section88ApplicationSentDate?: string; section88DvlaReceivedDate?: string; section88EvidenceType?: string; section88TrackingReference?: string; section88EvidenceReceived?: boolean; section88Confirmed?: boolean; section88CheckedBy?: string; section88CheckedAt?: number; section88Ended?: boolean; section88EndReason?: string;
  notes?: string; updatedAt?: number; source?: string;
  endorsementChangeAlert?: boolean; endorsementChangeDate?: string; endorsementChangeReviewedAt?: number;
};
type ComplianceForm = Omit<ComplianceRecord, "_docId" | "updatedAt" | "source">;
type AlertRecord = { _docId:string; key:string; driverName:string; title:string; detail:string; action:string; severity:string; status:string; owner?:string|null; acknowledgedAt?:string|null; firstDetectedAt?:string; resolvedAt?:string; resolution?:string };
type PreviewIssue = { driverName:string; title:string; detail:string; action:string; severity:string };
type CompliancePreview = { status:string; activeDrivers:number; openIssues:number; opened:number; escalated:number; issues:PreviewIssue[]; issuesTruncated:boolean };
async function triggerComplianceEvaluation() {
  try {
    const user = firebaseAuth?.currentUser;
    if (!user) return;
    const idToken = await user.getIdToken();
    const result = await fetch("/api/compliance-early-warning", { method:"POST", headers:{ Authorization:"Bearer "+idToken } });
    if (!result.ok) { const body = await result.json().catch(()=>({})); console.warn("[compliance-early-warning] trigger failed", body.error || result.status); }
  } catch (error) { console.warn("[compliance-early-warning] trigger failed", error); }
}

const emptyForm = (driverId: string, driverName: string): ComplianceForm => ({
  driverId, driverName, licenceNumber: "", licenceValidFrom: "", licenceValidTo: "", consentExpiry: "",
  cpcExpiry: "", tachoCardExpiry: "", cpcApplicability: "required", cpcApplicabilityReason: "", tachoApplicability: "required", tachoApplicabilityReason: "", dbsDate: "", trainingExpiry: "", endorsements: [], notes: "",
  section88ApplicationSentDate: "", section88DvlaReceivedDate: "", section88EvidenceType: "recorded-delivery", section88TrackingReference: "", section88EvidenceReceived: false, section88Confirmed: false, section88CheckedBy: "", section88Ended: false, section88EndReason: ""
});
const normalise = (value: string) => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
const nameKey = (value: string) => { const parts=normalise(value).split(" ").filter(Boolean); return parts.length>1 ? `${parts[0]} ${parts[parts.length-1]}` : parts[0]||""; };
const excludedCpcNames = new Set(["joanne marshall","krzysztof rojek","steven woodward","keith merrick","jordan sharples"]);
const endorsementNameAliases: Record<string,string> = { "c tilson":"coral tilson", "g boland":"gary boland" };
const excludedEndorsementDriverIds = new Set(["487","welby m"]);
const cpcAliases: Record<string,string> = { "mike todd":"michael todd", "michael todd":"mike todd", "tom sayce":"thomas sayce", "sale griffiths":"dale griffiths", "craig hobin":"steven craig hobin", "andrew ellis":"andy ellis", "patrick nottage":"pat nottage", "stephen hobin":"craig hobin", "mccall aaron":"aaron mccall", "steven king":"steve king", "carleam nuttall":"carl nuttall", "darren lewis":"darren lewis" };
const parseDate = (value: string) => {
  const raw = value.trim(); if (!raw) return "";
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (iso) return iso[0];
  const uk = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  const named = raw.match(/^(\d{1,2})[\\s-]+([A-Za-z]{3,9})[\\s-]+(\d{4})$/);
  const monthNames=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
  const namedMonth=named?monthNames.findIndex(month=>month===named[2].slice(0,3).toLowerCase())+1:0;
  const parts=uk?[Number(uk[1]),Number(uk[2]),Number(uk[3])]:named&&namedMonth?[Number(named[1]),namedMonth,Number(named[3])]:null;
  if(parts){const [day,month,year]=parts;const date=new Date(year,month-1,day);if(date.getFullYear()===year&&date.getMonth()===month-1&&date.getDate()===day)return `${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`;}
  return "";
};
const parseCsv = (source: string, delimiter: string) => {
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let quoted = false;
  for (let i = 0; i < source.length; i++) { const char = source[i]; if (char === '"' && quoted && source[i + 1] === '"') { cell += '"'; i++; } else if (char === '"') quoted = !quoted; else if (char === delimiter && !quoted) { row.push(cell.trim()); cell = ""; } else if ((char === "\n" || char === "\r") && !quoted) { if (char === "\r" && source[i + 1] === "\n") i++; row.push(cell.trim()); if (row.some(value => value !== "")) rows.push(row); row = []; cell = ""; } else cell += char; }
  row.push(cell.trim()); if (row.some(value => value !== "")) rows.push(row); return rows;
};
const daysUntil = (value?: string) => {
  if(typeof value!=="string"||!value.trim())return null;
  const match=value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!match)return null;
  const year=Number(match[1]),month=Number(match[2]),day=Number(match[3]);
  const expiry=Date.UTC(year,month-1,day);
  if(new Date(expiry).getUTCFullYear()!==year||new Date(expiry).getUTCMonth()!==month-1||new Date(expiry).getUTCDate()!==day)return null;
  const today=new Date();
  const todayUtc=Date.UTC(today.getFullYear(),today.getMonth(),today.getDate());
  return Math.round((expiry-todayUtc)/86400000);
};
const dateLabel = (value?: string) => value ? new Date(value+"T00:00:00").toLocaleDateString("en-GB",{day:"2-digit",month:"short",year:"numeric"}) : "Not recorded";
const statusFor = (value?: string) => { const days=daysUntil(value); if(days===null)return {label:"Missing",tone:"secondary"}; if(days<0)return {label:"Expired",tone:"destructive"}; if(days<=30)return {label:"Due within 30 days",tone:"destructive"}; if(days<=90)return {label:"Due within 90 days",tone:"outline"}; return {label:"In date",tone:"secondary"}; };
const complianceDates = ["licenceValidTo","consentExpiry","cpcExpiry","tachoCardExpiry","trainingExpiry"] as const;
const complianceLabels:Record<(typeof complianceDates)[number],string>={licenceValidTo:"Driving licence",consentExpiry:"DVLA consent",cpcExpiry:"Driver CPC",tachoCardExpiry:"Tachograph card",trainingExpiry:"Training"};
const isSection88Active=(record?:ComplianceRecord)=>{
  if(!record||!record.section88Confirmed||!record.section88EvidenceReceived||record.section88Ended||!record.section88DvlaReceivedDate)return false;
  const daysSinceReceipt=daysUntil(record.section88DvlaReceivedDate);
  return daysSinceReceipt!==null&&daysSinceReceipt<=0&&daysSinceReceipt>=-365;
};
const complianceAlerts=(record?:ComplianceRecord)=>{
  if(!record)return [];
  return complianceDates.filter(key=>!(key==="licenceValidTo"&&isSection88Active(record))).flatMap(key=>{
    const days=daysUntil(record[key]);
    return days!==null&&days<=90?[{key,label:complianceLabels[key],date:record[key]!,days,expired:days<0}]:[];
  }).sort((a,b)=>a.days-b.days);
};

export default function ComplianceCentre() {
  const { profile, state, refresh, error: workspaceError } = useWorkspace();
  const [records,setRecords]=useState<ComplianceRecord[]>([]);
  const [earlyWarnings,setEarlyWarnings]=useState<AlertRecord[]>([]);
  const [compliancePreview,setCompliancePreview]=useState<CompliancePreview|null>(null);
  const [runningPreview,setRunningPreview]=useState(false);
  const [search,setSearch]=useState("");
  const [activeFilter,setActiveFilter]=useState<"all"|"due"|"expired"|"missing">("all");
  const registerRef=useRef<HTMLElement>(null);
  const [importing,setImporting]=useState(false);
  const [preview,setPreview]=useState<{matched:number;unmatched:string[];ambiguous:string[];invalid:number;rows:any[]}|null>(null);
  const [manualMatches,setManualMatches]=useState<Record<string,string>>({});
  const [selected,setSelected]=useState<any|null>(null);
  const [showDriverPicker,setShowDriverPicker]=useState(false);
  const [driverToAdd,setDriverToAdd]=useState("");
  const [form,setForm]=useState<ComplianceForm|null>(null);
  const [saving,setSaving]=useState(false);
  const [endorsement,setEndorsement]=useState<Endorsement>({offenceCode:"",points:3,offenceDate:"",expiryDate:""});
  const fileRef=useRef<HTMLInputElement>(null);
  const endorsementFileRef=useRef<HTMLInputElement>(null);
  const [importingEndorsements,setImportingEndorsements]=useState(false);
  const [endorsementImportReport,setEndorsementImportReport]=useState<{completedAt:number;imported:number;alreadyPresent:number;excluded:number;invalidRows:string[];unmatched:string[];details:{driverName:string;driverId:string;code:string;points:number;offenceDate:string;expiryDate:string;status:"Imported"|"Already present"}[]} | null>(null);
  const [importingTacho,setImportingTacho]=useState(false);
  const tachoFileRef=useRef<HTMLInputElement>(null);
  const [sendingTestEmail,setSendingTestEmail]=useState(false);
  useEffect(()=>{
    if(!firebaseDb)return;
    console.info("[Firestore read audit]", { time:new Date().toISOString(), page:window.location.pathname, event:"listener-attached", collection:"ops_driver_compliance" });
    let firstSnapshot=true;
    const unsubscribe=onSnapshot(query(collection(firebaseDb,"ops_driver_compliance")),snap=>{
      const changes=snap.docChanges();
      console.info("[Firestore read audit]", {
        time:new Date().toISOString(), page:window.location.pathname,
        event:firstSnapshot?"initial-snapshot":"snapshot-update",
        collection:"ops_driver_compliance", documentsInSnapshot:snap.size,
        changedDocuments:changes.length,
        added:changes.filter(change=>change.type==="added").length,
        modified:changes.filter(change=>change.type==="modified").length,
        removed:changes.filter(change=>change.type==="removed").length
      });
      firstSnapshot=false;
      setRecords(snap.docs.map(item=>({_docId:item.id,...item.data()} as ComplianceRecord)));
    },()=>toast.error("Compliance records could not be loaded."));
    return ()=>{ unsubscribe(); console.info("[Firestore read audit]", { time:new Date().toISOString(), page:window.location.pathname, event:"listener-detached", collection:"ops_driver_compliance" }); };
  },[]);
  // Backfill the red review flag for recent convictions already stored before this feature existed.
  // A later imported conviction sets endorsementChangeReviewedAt, preventing this from re-flagging it.
  useEffect(()=>{
    if(!firebaseDb||!records.length)return;
    const cutoff=Date.now()-180*24*60*60*1000;
    for(const record of records){
      if(record.endorsementChangeAlert||record.endorsementChangeReviewedAt)continue;
      const latestDate=(record.endorsements||[]).map(item=>item.convictionDate||item.offenceDate).filter(Boolean).sort((a,b)=>b.localeCompare(a))[0];
      if(!latestDate||new Date(latestDate+"T00:00:00").getTime()<cutoff)continue;
      void updateDoc(doc(firebaseDb,"ops_driver_compliance",record._docId),{
        endorsementChangeAlert:true,
        endorsementChangeDate:latestDate,
        updatedAt:Date.now(),
        updatedBy:"system-recent-conviction-backfill"
      }).catch(error=>console.warn("[compliance] recent conviction flag backfill failed",record.driverName,error));
    }
  },[records]);
  useEffect(()=>{
    if(!firebaseDb)return;
    return onSnapshot(query(collection(firebaseDb,"ops_compliance_alerts")),snap=>{
      setEarlyWarnings(snap.docs.map(item=>({_docId:item.id,...item.data()} as AlertRecord)).sort((a,b)=>{
        const order=(x:AlertRecord)=>x.severity==="critical"?0:x.severity==="high"?1:2;
        return order(a)-order(b)||String(a.driverName).localeCompare(String(b.driverName));
      }));
    },error=>console.warn("[compliance-early-warning] alerts could not be loaded",error));
  },[]);
  const allDrivers=useMemo(()=>state.drivers||[],[state.drivers]);
  const drivers=useMemo(()=> allDrivers.filter((d:any)=>d.active!==false).sort((a:any,b:any)=>a.name.localeCompare(b.name)),[allDrivers]);
  const automaticDriverMatch=(row:any)=>{const byId=row.sourceDriverId?drivers.filter((d:any)=>[d.id,d.driverId,d.driverCode].some(value=>value!==undefined&&String(value).trim()===row.sourceDriverId)):[];if(byId.length)return byId;const target=cpcAliases[nameKey(row.driverName)]||nameKey(row.driverName);return drivers.filter((d:any)=>nameKey(d.name)===target);};
  const importDriverFor=(row:any)=>{const automatic=automaticDriverMatch(row);if(automatic.length===1)return automatic[0];const chosen=manualMatches[row.driverName];return chosen?drivers.find((d:any)=>d._docId===chosen):undefined;};
  const readyToImport=preview?preview.rows.filter((row:any)=>!excludedCpcNames.has(nameKey(row.driverName))&&row.licenceValidTo&&!!importDriverFor(row)).length:0;
  const needsManualMatch=preview?preview.rows.filter((row:any)=>!excludedCpcNames.has(nameKey(row.driverName))&&row.licenceValidTo&&automaticDriverMatch(row).length!==1):[];
  const rows=useMemo(()=>drivers.map((driver:any)=>{
    const matches=records.filter(r=>(r.driverId&&r.driverId===driver._docId)||normalise(r.driverName)===normalise(driver.name));
    return {driver,record:matches[0],duplicate:matches.length>1};
  }).filter(item=>!search||item.driver.name.toLowerCase().includes(search.toLowerCase())),[drivers,records,search]);
  const expiring=rows.filter(x=>complianceAlerts(x.record).some(alert=>!alert.expired)).length;
  const expired=rows.filter(x=>complianceAlerts(x.record).some(alert=>alert.expired)).length;
  const missing=rows.filter(x=>!x.record?.licenceValidTo).length;
  const filteredRows=useMemo(()=>rows.filter(x=>{const alerts=complianceAlerts(x.record);if(activeFilter==="due")return alerts.some(alert=>!alert.expired);if(activeFilter==="expired")return alerts.some(alert=>alert.expired);if(activeFilter==="missing")return !x.record?.licenceValidTo;return true;}).sort((a,b)=>{
    const urgency=(item:typeof rows[number])=>{
      const alerts=complianceAlerts(item.record);
      if(alerts.some(alert=>alert.expired))return 0;
      if(alerts.some(alert=>alert.days<=30))return 1;
      if(alerts.some(alert=>alert.days<=90))return 2;
      if(!item.record?.licenceValidTo)return 3;
      return 4;
    };
    const daysToNextExpiry=(item:typeof rows[number])=>{
      const alerts=complianceAlerts(item.record);
      return alerts.length?Math.min(...alerts.map(alert=>alert.days)):Number.POSITIVE_INFINITY;
    };
    return urgency(a)-urgency(b)||daysToNextExpiry(a)-daysToNextExpiry(b)||a.driver.name.localeCompare(b.driver.name);
  }),[rows,activeFilter]);
  const selectFilter=(filter:"all"|"due"|"expired"|"missing")=>{setActiveFilter(filter);setSearch("");window.setTimeout(()=>registerRef.current?.scrollIntoView({behavior:"smooth",block:"start"}),50);};
  const openEditor=(driver:any,record?:ComplianceRecord)=>{setSelected(driver);setForm(record?{...emptyForm(driver._docId,driver.name),...record,driverId:driver._docId,driverName:driver.name}:emptyForm(driver._docId,driver.name));setEndorsement({offenceCode:"",points:3,offenceDate:"",expiryDate:""});};
  const closeEditor=()=>{setSelected(null);setForm(null);};
  const saveRecord=async()=>{if(!firebaseDb||!profile||!selected||!form)return;if(form.section88Confirmed&&(!form.section88ApplicationSentDate||!form.section88DvlaReceivedDate||!form.section88EvidenceReceived||!form.section88EvidenceType)){toast.error("To confirm Section 88, record the application date and evidence received first.");return;}if(!form.licenceValidTo){toast.error("Enter the driving licence expiry date, or leave this record unsaved until confirmed.");return;}if(form.cpcApplicability==="not-applicable"&&!form.cpcApplicabilityReason?.trim()){toast.error("Add a reason for marking Driver CPC not applicable.");return;}if(form.tachoApplicability==="not-applicable"&&!form.tachoApplicabilityReason?.trim()){toast.error("Add a reason for marking the tachograph card not applicable.");return;}setSaving(true);try{
    const payload:any={...form,driverId:selected._docId,driverName:selected.name,endorsements:form.endorsements||[],cpcApplicabilityCheckedBy:form.cpcApplicability==="not-applicable"?(profile.displayName||profile.userId):"",cpcApplicabilityCheckedAt:form.cpcApplicability==="not-applicable"?Date.now():undefined,tachoApplicabilityCheckedBy:form.tachoApplicability==="not-applicable"?(profile.displayName||profile.userId):"",tachoApplicabilityCheckedAt:form.tachoApplicability==="not-applicable"?Date.now():undefined,section88CheckedBy:form.section88Confirmed?(profile.displayName||profile.userId):"",section88CheckedAt:form.section88Confirmed?(form.section88CheckedAt||Date.now()):undefined,updatedAt:Date.now(),updatedBy:profile.displayName||profile.userId};Object.keys(payload).forEach(key=>{if(payload[key]===undefined)delete payload[key];});
    const existing=records.find(r=>r.driverId===selected._docId)||records.find(r=>normalise(r.driverName)===normalise(selected.name));
    if(existing)await updateDoc(doc(firebaseDb,"ops_driver_compliance",existing._docId),payload);else await addDoc(collection(firebaseDb,"ops_driver_compliance"),{...payload,createdAt:Date.now(),createdBy:profile.displayName||profile.userId});
    await refresh();void triggerComplianceEvaluation();closeEditor();toast.success("Driver compliance record saved.");
  }catch(error){toast.error(error instanceof Error?error.message:"Compliance record could not be saved.");}finally{setSaving(false);}};
  const markDriverInactive=async()=>{
    if(!firebaseDb||!profile||!selected)return;
    if(!["lead","manager"].includes(profile.memberRole)){toast.error("Only a lead or manager can change a driver's employment status.");return;}
    if(!window.confirm(`Mark ${selected.name} as inactive? They will be removed from active driver lists, but all historical records will be retained.`))return;
    try{
      await updateDoc(doc(firebaseDb,"ops_drivers",selected._docId),{active:false,employmentStatus:"inactive",inactiveAt:Date.now(),inactiveBy:profile.displayName||profile.userId,updatedAt:Date.now()});
      await refresh();
      closeEditor();
      toast.success(`${selected.name} moved to inactive drivers. Historical records have been retained.`);
    }catch(error){toast.error(error instanceof Error?error.message:"Driver could not be marked inactive.");}
  };
  const addEndorsement=()=>{if(!form||!endorsement.offenceCode.trim()||!endorsement.offenceDate||!Number.isFinite(endorsement.points)||endorsement.points<1||endorsement.points>11){toast.error("Enter the offence code, date and points (1 to 11).");return;}setForm({...form,endorsements:[...(form.endorsements||[]),{...endorsement,offenceCode:endorsement.offenceCode.trim().toUpperCase(),createdAt:Date.now()}]});setEndorsement({offenceCode:"",points:3,offenceDate:"",expiryDate:""});};
  const importEndorsementFile=async(file:File)=>{
    if(!firebaseDb||!profile)return;
    setImportingEndorsements(true);
    setEndorsementImportReport(null);
    try{
      const source=(await file.text()).replace(/^\uFEFF/,"");
      const delimiter=source.split(/\r?\n/,1)[0]?.includes("\t")?"\t":",";
      const table=parseCsv(source,delimiter);
      if(table.length<2)throw new Error("The endorsement file contains no data rows.");
      const headers=table[0].map(h=>h.toLowerCase().replace(/[^a-z0-9]/g,""));
      const idx=(...names:string[])=>headers.findIndex(h=>names.includes(h));
      const idCol=idx("driverid","drivercode");
      const nameCol=idx("drivername","name","fullname");
      const codeCol=idx("endorsementcode","offencecode","code");
      const offenceCol=idx("offencedate");
      const convictionCol=idx("convictiondate");
      const pointsCol=idx("points");
      const expiryCol=idx("pointsexpiry","expirydate");
      const descriptionCol=idx("description");
      const disqualifiedCol=idx("disqualified");
      const disqualificationEndCol=idx("disqualificationenddate");
      if(idCol<0||codeCol<0||offenceCol<0||pointsCol<0||expiryCol<0)throw new Error("Required columns missing. Include DriverID, EndorsementCode, OffenceDate, Points and PointsExpiry.");
      const parsed=table.slice(1).map((cells,index)=>({
        line:index+2,driverId:(cells[idCol]||"").trim(),driverName:nameCol>=0?(cells[nameCol]||"").trim():"",code:(cells[codeCol]||"").trim().toUpperCase(),
        offenceDate:parseDate(cells[offenceCol]||""),convictionDate:convictionCol>=0?parseDate(cells[convictionCol]||""):"",
        points:Number(String(cells[pointsCol]||"").trim().replace(/[^0-9.-]/g,"")),rawPoints:String(cells[pointsCol]||"").trim(),expiryDate:parseDate(cells[expiryCol]||""),
        description:descriptionCol>=0?(cells[descriptionCol]||""):"",
        disqualified:disqualifiedCol>=0?(cells[disqualifiedCol]||""):"",
        disqualificationEndDate:disqualificationEndCol>=0?parseDate(cells[disqualificationEndCol]||""):""
      })).filter(row=>row.driverId||row.code);
      let imported=0,alreadyPresent=0,excluded=0,unmatched:string[]=[];
      const invalidRows:string[]=[];
      const byDriver=new Map<string,any>();
      const importDetails:{driverName:string;driverId:string;code:string;points:number;offenceDate:string;expiryDate:string;status:"Imported"|"Already present"}[]=[];
      for(const row of parsed){
        if(excludedEndorsementDriverIds.has(row.driverId.trim().toLowerCase())||["steven poolton","marcus welby"].includes(nameKey(row.driverName))){excluded++;continue;}
        const invalidFields=[!row.driverId?"driver ID":"",!row.code?"endorsement code":"",!row.offenceDate?"offence date (unsupported or blank format)":"",!Number.isInteger(row.points)||row.points<1||row.points>11?"points value '"+(row.rawPoints||"(blank)")+"' (must be a whole number from 1 to 11)":"",!row.expiryDate?"points expiry date (unsupported or blank format)":""].filter(Boolean);
        if(invalidFields.length){invalidRows.push("line "+row.line+": "+invalidFields.join(", "));continue;}
        const idMatches=allDrivers.filter((d:any)=>[d.id,d.driverId,d.driverCode].some(value=>value!==undefined&&String(value).trim().toLowerCase()===row.driverId.toLowerCase()));
        const resolvedName=endorsementNameAliases[nameKey(row.driverName)]||nameKey(row.driverName);
        const exactNameMatches=row.driverName?allDrivers.filter((d:any)=>normalise(d.name)===normalise(row.driverName)):[];
        const nameMatches=row.driverName?allDrivers.filter((d:any)=>nameKey(d.name)===resolvedName||nameKey(d.name).endsWith(" "+resolvedName)):[];
        // Coach Manager exports can carry an ID that does not match the app's driver directory.
        // A unique exact full-name match is the strongest safe link for these rows.
        const driver=exactNameMatches.length===1?exactNameMatches[0]:idMatches.length===1?idMatches[0]:nameMatches.length===1?nameMatches[0]:undefined;
        if(!driver){unmatched.push(row.driverId+(row.driverName?" / "+row.driverName:"")+" (line "+row.line+")");continue;}
        const key=driver._docId;
        if(!byDriver.has(key))byDriver.set(key,{driver,rows:[]});
        byDriver.get(key).rows.push(row);
      }
      // Save every safely matched driver group. Unmatched rows are reported separately,
      // rather than blocking valid endorsements for other drivers in the same export.
      for(const {driver,rows:driverRows} of byDriver.values()){
        const existing=records.find(r=>r.driverId===driver._docId)||records.find(r=>normalise(r.driverName)===normalise(driver.name));
        const previous=existing||emptyForm(driver._docId,driver.name);
        const endorsements=[...(previous.endorsements||[])];
        const newlyImportedRows:typeof driverRows=[];
        for(const row of driverRows){
          const duplicate=endorsements.some(item=>item.offenceCode.toUpperCase()===row.code&&item.offenceDate===row.offenceDate&&Number(item.points)===row.points);
          if(duplicate){alreadyPresent++;importDetails.push({driverName:driver.name,driverId:row.driverId,code:row.code,points:row.points,offenceDate:row.offenceDate,expiryDate:row.expiryDate,status:"Already present"});continue;}
          endorsements.push({offenceCode:row.code,points:row.points,offenceDate:row.offenceDate,expiryDate:row.expiryDate,convictionDate:row.convictionDate,description:row.description,disqualified:row.disqualified,disqualificationEndDate:row.disqualificationEndDate,createdAt:Date.now()});
          newlyImportedRows.push(row);
          importDetails.push({driverName:driver.name,driverId:row.driverId,code:row.code,points:row.points,offenceDate:row.offenceDate,expiryDate:row.expiryDate,status:"Imported"});
          imported++;
        }
        const now=Date.now();
        const newLatestDate=newlyImportedRows.map(row=>row.convictionDate||row.offenceDate).filter(Boolean).sort((a,b)=>b.localeCompare(a))[0]||"";
        const previousChangeDate=previous.endorsementChangeDate||"";
        const hasLaterImportedDate=!!previous.endorsementChangeAlert&&!!newLatestDate&&!!previousChangeDate&&newLatestDate>previousChangeDate;
        const allLatestDate=endorsements.map(item=>item.convictionDate||item.offenceDate).filter(Boolean).sort((a,b)=>b.localeCompare(a))[0]||"";
        const recentExistingDate=!!allLatestDate&&new Date(allLatestDate+"T00:00:00").getTime()>=now-180*24*60*60*1000;
        const endorsementChangeAlert=previous.endorsementChangeAlert?(!hasLaterImportedDate):newlyImportedRows.length>0||recentExistingDate;
        const endorsementChangeDate=endorsementChangeAlert?(previous.endorsementChangeAlert?previousChangeDate:(newLatestDate||allLatestDate)):(previousChangeDate||allLatestDate);
        const shouldSave=endorsements.length!==(previous.endorsements||[]).length||(!previous.endorsementChangeAlert&&endorsementChangeAlert)||hasLaterImportedDate;
        if(!shouldSave)continue;
        const payload={...previous,driverId:driver._docId,driverName:driver.name,endorsements,endorsementChangeAlert,endorsementChangeDate,endorsementChangeReviewedAt:hasLaterImportedDate?now:previous.endorsementChangeReviewedAt,source:"coach-manager-endorsement-import",updatedAt:now,updatedBy:profile.displayName||profile.userId};
        if(existing)await updateDoc(doc(firebaseDb,"ops_driver_compliance",existing._docId),payload);
        else await addDoc(collection(firebaseDb,"ops_driver_compliance"),{...payload,createdAt:now,createdBy:profile.displayName||profile.userId});
      }
      await refresh();void triggerComplianceEvaluation();
      setEndorsementImportReport({completedAt:Date.now(),imported,alreadyPresent,excluded,invalidRows,unmatched,details:importDetails});
      const summary=imported+" endorsements imported, "+alreadyPresent+" already present, "+excluded+" excluded (former drivers), "+invalidRows.length+" invalid rows skipped.";
      if(invalidRows.length||unmatched.length)toast.warning(summary+" "+[...invalidRows,...(unmatched.length?["Unmatched: "+unmatched.join(", ")]:[])].join("; "));
      else toast.success(summary);
    }catch(error){toast.error(error instanceof Error?error.message:"Endorsement import failed.");}
    finally{setImportingEndorsements(false);}
  };
  const importTachoFile=async(file:File)=>{
    if(!firebaseDb||!profile)return;
    setImportingTacho(true);
    try{
      const source=(await file.text()).replace(/^\uFEFF/,"");
      const delimiter=source.split(/\r?\n/,1)[0]?.includes("\t")?"\t":",";
      const table=parseCsv(source,delimiter);
      if(table.length<2)throw new Error("The tachograph file contains no data rows.");
      const headers=table[0].map(h=>h.toLowerCase().replace(/[^a-z0-9]/g,""));
      const idx=(...names:string[])=>headers.findIndex(h=>names.includes(h));
      const idCol=idx("driverid","drivercode","fleetdriverid");
      const firstCol=idx("firstname","driverfirstname","drivername","name");
      const surnameCol=idx("surname","lastname","driversurname");
      const expiryCol=idx("validto","cardvalidto","tachocardexpiry","expirydate");
      if(idCol<0||expiryCol<0)throw new Error("Required columns missing. Include DriverID and ValidTo.");
      const rows=table.slice(1).map((cells,index)=>{
        const driverId=(cells[idCol]||"").trim();
        const first=firstCol>=0?(cells[firstCol]||"").trim():"";
        const surname=surnameCol>=0?(cells[surnameCol]||"").trim():"";
        const driverName=surname?[first,surname].filter(Boolean).join(" "):first;
        const raw=(cells[expiryCol]||"").trim();
        return {line:index+2,driverId,driverName,expiry:parseDate(raw),raw};
      }).filter(row=>row.driverId||row.driverName||row.raw);
      if(!rows.length)throw new Error("No tachograph card records found.");
      const invalid=rows.filter(row=>!row.expiry);
      if(invalid.length)throw new Error("Import stopped: missing or invalid ValidTo date on CSV line(s) "+invalid.slice(0,8).map(row=>row.line).join(", ")+". No records changed.");
      const grouped=new Map<string,{driver:any;dates:Set<string>}>();
      const unmatched:string[]=[];
      const ambiguous:string[]=[];
      for(const row of rows){
        const byId=drivers.filter((d:any)=>[d.id,d.driverId,d.driverCode].some(v=>v!==undefined&&String(v).trim().toLowerCase()===row.driverId.toLowerCase()));
        const byName=row.driverName?drivers.filter((d:any)=>nameKey(d.name)===nameKey(row.driverName)):[];
        const matches=byId.length?byId:byName;
        if(matches.length!==1){
          const label=(row.driverId||"No ID")+(row.driverName?" / "+row.driverName:"");
          (matches.length>1?ambiguous:unmatched).push(label);
          continue;
        }
        const driver=matches[0];
        if(!grouped.has(driver._docId))grouped.set(driver._docId,{driver,dates:new Set<string>()});
        grouped.get(driver._docId)!.dates.add(row.expiry);
      }
      const conflicts=[...grouped.values()].filter(item=>item.dates.size!==1);
      const safe=[...grouped.values()].filter(item=>item.dates.size===1);
      if(!safe.length)throw new Error("No safe driver matches found. No records were changed.");
      const confirmed=window.confirm("TACHOGRAPH CARD IMPORT REVIEW\
\
"+safe.length+" drivers ready to update\
"+unmatched.length+" unmatched\
"+ambiguous.length+" ambiguous\
"+conflicts.length+" conflicting date groups\
\
Only tachograph card expiry will be changed. Other compliance details will be retained. Continue?");
      if(!confirmed)return;
      let updated=0;
      for(const item of safe){
        const existing=records.find(r=>r.driverId===item.driver._docId)||records.find(r=>normalise(r.driverName)===normalise(item.driver.name));
        const previous=existing||emptyForm(item.driver._docId,item.driver.name);
        const payload={...previous,driverId:item.driver._docId,driverName:item.driver.name,tachoCardExpiry:[...item.dates][0],source:"tachograph-card-import",updatedAt:Date.now(),updatedBy:profile.displayName||profile.userId};
        if(existing)await updateDoc(doc(firebaseDb,"ops_driver_compliance",existing._docId),payload);
        else await addDoc(collection(firebaseDb,"ops_driver_compliance"),{...payload,createdAt:Date.now(),createdBy:profile.displayName||profile.userId});
        updated++;
      }
      await refresh();void triggerComplianceEvaluation();
      const summary=updated+" tachograph card dates updated. "+unmatched.length+" unmatched, "+ambiguous.length+" ambiguous, "+conflicts.length+" conflicting groups left unchanged.";
      if(unmatched.length||ambiguous.length||conflicts.length)toast.warning(summary);
      else toast.success(summary);
    }catch(error){toast.error(error instanceof Error?error.message:"Tachograph card import failed.");}
    finally{setImportingTacho(false);}
  };
  const parseFile=async(file:File)=>{
    const source=(await file.text()).replace(/^\uFEFF/,"");const delimiter=source.split(/\r?\n/,1)[0]?.includes("\t")?"\t":",";const table=parseCsv(source,delimiter);
    if(table.length<2)return toast.error("The file does not contain any driver rows.");
    const headers=table[0].map(h=>h.toLowerCase().replace(/[^a-z0-9]/g,""));
    const index=(...names:string[])=>headers.findIndex(h=>names.includes(h));
    const sourceId=index("driverid","drivercode","fleetdriverid");const first=index("licencefirstname","firstname","drivername","name");const surname=index("licencesurname","surname","lastname");const expiry=index("licencevalidto","licenceexpiry","expirydate");const from=index("licencevalidfrom","validfrom");const number=index("licencenumber","drivinglicencenumber");const consent=index("consentexpiry","consentvalidto");const cpc=index("cpcexpirypcv","cpcexpiry","cpcvalidto");const risk=index("riskgroup");const priority=index("priority");const booking=index("bookingstatus");const booked=index("bookedcoursedate");const completed=index("completiondate");
    if(first<0||expiry<0)return toast.error("Required columns missing. Include a driver name and LICENCEVALIDTO.");
    let invalid=0;const parsed=table.slice(1).map(cells=>{const driverName=(surname>=0?[cells[first],cells[surname]].filter(Boolean).join(" "):cells[first]||"").trim();const rawExpiry=cells[expiry]||"";const licenceValidTo=parseDate(rawExpiry);if(rawExpiry&&!licenceValidTo)invalid++;return {sourceDriverId:sourceId>=0?(cells[sourceId]||"").trim():"",driverName,licenceNumber:number>=0?cells[number]||"": "",licenceValidFrom:from>=0?parseDate(cells[from]||""):"",licenceValidTo,consentExpiry:consent>=0?parseDate(cells[consent]||""):"",cpcExpiry:cpc>=0?parseDate(cells[cpc]||""):"",cpcRiskGroup:risk>=0?cells[risk]||"": "",cpcPriority:priority>=0?cells[priority]||"": "",cpcBookingStatus:booking>=0?cells[booking]||"": "",cpcBookedCourseDate:booked>=0?parseDate(cells[booked]||""):"",cpcCompletionDate:completed>=0?parseDate(cells[completed]||""):""};}).filter(r=>r.driverName);
    const unmatched:string[]=[];const ambiguous:string[]=[];let matched=0;
    parsed.forEach(r=>{if(excludedCpcNames.has(nameKey(r.driverName)))return;const byId=r.sourceDriverId?drivers.filter((d:any)=>[d.id,d.driverId,d.driverCode].some(value=>value!==undefined&&String(value).trim()===r.sourceDriverId)):[];const target=cpcAliases[nameKey(r.driverName)]||nameKey(r.driverName);const found=byId.length?byId:drivers.filter((d:any)=>nameKey(d.name)===target);if(found.length===1&&r.licenceValidTo)matched++;else if(found.length>1)ambiguous.push(r.driverName);else if(!found.length)unmatched.push(r.driverName);});
    setManualMatches({});setPreview({matched,unmatched,ambiguous,invalid,rows:parsed});
  };
  const saveImport=async()=>{if(!firebaseDb||!preview)return;setImporting(true);try{let saved=0;for(const row of preview.rows){if(excludedCpcNames.has(nameKey(row.driverName)))continue;const chosen=manualMatches[row.driverName];const found=chosen?drivers.filter((d:any)=>d._docId===chosen):automaticDriverMatch(row);if(found.length!==1||!row.licenceValidTo)continue;const existing=records.find(r=>r.driverId===found[0]._docId)||records.find(r=>normalise(r.driverName)===normalise(row.driverName));const previous=existing||emptyForm(found[0]._docId,found[0].name);const payload={...previous,driverId:found[0]._docId,driverName:found[0].name,licenceNumber:row.licenceNumber||previous.licenceNumber||"",licenceValidFrom:row.licenceValidFrom||previous.licenceValidFrom||"",licenceValidTo:row.licenceValidTo,consentExpiry:row.consentExpiry||previous.consentExpiry||"",cpcExpiry:row.cpcExpiry||previous.cpcExpiry||"",cpcRiskGroup:row.cpcRiskGroup||previous.cpcRiskGroup||"",cpcPriority:row.cpcPriority||previous.cpcPriority||"",cpcBookingStatus:row.cpcBookingStatus||previous.cpcBookingStatus||"",cpcBookedCourseDate:row.cpcBookedCourseDate||previous.cpcBookedCourseDate||"",cpcCompletionDate:row.cpcCompletionDate||previous.cpcCompletionDate||"",source:"licence-cpc-matrix-import",updatedAt:Date.now(),updatedBy:profile?.displayName||"Operations"};if(existing)await updateDoc(doc(firebaseDb,"ops_driver_compliance",existing._docId),payload);else await addDoc(collection(firebaseDb,"ops_driver_compliance"),{...payload,createdAt:Date.now()});saved++;}setPreview(null);setManualMatches({});await refresh();void triggerComplianceEvaluation();toast.success(`${saved} driver compliance records imported. Existing fields not present in the file were retained.`);}catch(error){toast.error(error instanceof Error?error.message:"Import failed. Some earlier rows may already have been saved, check the register before retrying.");}finally{setImporting(false);}};
  if(workspaceError)return <LoadError message={`Compliance data could not be loaded: ${workspaceError.message}`} onRetry={()=>void refresh()}/>;
  if(!profile)return <LoadError message="Sign in to view driver compliance." onRetry={()=>void refresh()}/>;
  const sendTestEmail=async()=>{
    const user=firebaseAuth?.currentUser;
    if(!user||profile.memberRole!=="lead"||user.email?.trim().toLowerCase()!=="bc@swanstravel.com"){toast.error("Only the operations lead can send the test email.");return;}
    setSendingTestEmail(true);
    try{
      const idToken=await user.getIdToken();
      const result=await fetch("/api/driver-compliance-alerts",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+idToken},body:JSON.stringify({})});
      const body=await result.json().catch(()=>({}));
      if(!result.ok||body.status!=="sent")throw new Error(body.error||"The test email could not be sent.");
      toast.success("Test email accepted by the mail service for bc@swanstravel.com. Check your inbox and junk folder.");
    }catch(error){toast.error(error instanceof Error?error.message:"Test email failed.");}
    finally{setSendingTestEmail(false);}
  };
  const updateAlertAction=async(alert:AlertRecord,action:"acknowledge"|"assign")=>{
    if(!firebaseDb||!profile)return;
    const userName=profile.displayName||profile.userId;
    const now=Date.now();
    try{
      const changes=action==="acknowledge"?{acknowledgedAt:new Date(now).toISOString(),acknowledgedBy:userName}:{owner:userName,ownerAssignedAt:new Date(now).toISOString(),ownerAssignedBy:userName};
      await updateDoc(doc(firebaseDb,"ops_compliance_alerts",alert._docId),changes);
      await addDoc(collection(firebaseDb,"ops_compliance_alert_activity"),{alertId:alert._docId,alertKey:alert.key,driverName:alert.driverName,action,actor:userName,actorUserId:profile.userId,createdAt:now});
      toast.success(action==="acknowledge"?"Alert acknowledged.":"Alert assigned to you.");
    }catch(error){toast.error(error instanceof Error?error.message:"Alert action could not be saved.");}
  };
  const runCompliancePreview=async()=>{
    const user=firebaseAuth?.currentUser;
    if(!user){toast.error("Sign in again before running a compliance preview.");return;}
    setRunningPreview(true);
    try{
      const idToken=await user.getIdToken();
      const response=await fetch("/api/compliance-early-warning?preview=1",{method:"POST",headers:{Authorization:"Bearer "+idToken}});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(result.error||"The preview check could not be completed.");
      setCompliancePreview(result);
      toast.success(`Read-only check complete: ${result.openIssues} issue(s). No records changed and no email sent.`);
    }catch(error){toast.error(error instanceof Error?error.message:"The preview check could not be completed.");}
    finally{setRunningPreview(false);}
  };
  const totalPoints=(form?.endorsements||[]).reduce((sum,item)=>sum+Number(item.points||0),0);
  const exportComplianceRegister=()=>{
    const headers=["DriverDirectoryDocId","DriverID","DriverCode","DriverName","Depot","Active","ComplianceDocId","LicenceNumber","LicenceValidFrom","LicenceValidTo","ConsentExpiry","CPCExpiry","TachoCardExpiry","CPCApplicability","TachoApplicability","DBSDate","TrainingExpiry","UpdatedAt","Source"];
    const csvCell=(value:unknown)=>{const text= value===null||value===undefined?"":String(value);return '"'+text.replace(/"/g,'""')+'"';};
    const used=new Set<string>();
    const rows=allDrivers.map((driver:any)=>{
      const record=records.find(r=>r.driverId&&r.driverId===driver._docId)||records.find(r=>normalise(r.driverName)===normalise(driver.name));
      if(record)used.add(record._docId);
      return [driver._docId,driver.id,driver.driverCode,driver.name,driver.depot,driver.active!==false,record?._docId,record?.licenceNumber,record?.licenceValidFrom,record?.licenceValidTo,record?.consentExpiry,record?.cpcExpiry,record?.tachoCardExpiry,record?.cpcApplicability,record?.tachoApplicability,record?.dbsDate,record?.trainingExpiry,record?.updatedAt,record?.source];
    });
    records.filter(record=>!used.has(record._docId)).forEach(record=>{
      rows.push(["",record.driverId,"",record.driverName,"","",record._docId,record.licenceNumber,record.licenceValidFrom,record.licenceValidTo,record.consentExpiry,record.cpcExpiry,record.tachoCardExpiry,record.cpcApplicability,record.tachoApplicability,record.dbsDate,record.trainingExpiry,record.updatedAt,record.source]);
    });
    const csv=[headers,...rows].map(row=>row.map(csvCell).join(",")).join("\\r\\n");
    const blob=new Blob(["\\uFEFF",csv],{type:"text/csv;charset=utf-8;"});
    const url=URL.createObjectURL(blob);
    const link=document.createElement("a");
    link.href=url;
    link.download="ops-compliance-driver-export-"+new Date().toISOString().slice(0,10)+".csv";
    document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
    toast.success("Read-only export created. No compliance or driver records were changed.");
  };
  return <div className="mx-auto max-w-[1450px] pb-10">
    <header className="relative overflow-hidden rounded-2xl bg-[#102F46] px-5 py-6 text-white shadow-[0_18px_38px_-22px_rgba(16,47,70,0.72)] sm:px-7 sm:py-7"><div className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full border-[28px] border-[#35C9C3]/10"/><div className="relative flex flex-col gap-5"><div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#9DE8E5]">Driver management</p><h1 className="mt-2 text-2xl font-semibold tracking-[-0.035em] text-white sm:text-3xl">Compliance Centre</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-[#C8DCE7]">Manage licence, CPC, tachograph, DBS, training and endorsement records.</p></div><div className="flex flex-wrap gap-2">{["lead","manager"].includes(profile.memberRole)&&<Button variant="outline" className="h-10 border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white" onClick={exportComplianceRegister}><Download className="mr-2 h-4 w-4"/>Export driver + compliance CSV</Button>}{profile.memberRole==="lead"&&<Button variant="outline" className="h-10 border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white" disabled={sendingTestEmail} onClick={()=>void sendTestEmail()}><Mail className="mr-2 h-4 w-4"/>{sendingTestEmail?"Sending test…":"Send test email"}</Button>}<input ref={fileRef} type="file" accept=".csv,.tsv,.txt" className="hidden" onChange={e=>{const f=e.target.files?.[0];if(f)void parseFile(f);e.currentTarget.value="";}}/><input ref={endorsementFileRef} type="file" accept=".csv,.tsv,.txt" className="hidden" onChange={e=>{const f=e.target.files?.[0];if(f)void importEndorsementFile(f);e.currentTarget.value="";}}/><input ref={tachoFileRef} type="file" accept=".csv,.tsv,.txt" className="hidden" onChange={e=>{const f=e.target.files?.[0];if(f)void importTachoFile(f);e.currentTarget.value="";}}/><Button variant="outline" className="h-10 border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white" onClick={()=>fileRef.current?.click()}><FileUp className="mr-2 h-4 w-4"/>Import licence + CPC CSV</Button><Button variant="outline" className="h-10 border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white" disabled={importingEndorsements} onClick={()=>endorsementFileRef.current?.click()}><FileUp className="mr-2 h-4 w-4"/>{importingEndorsements?"Importing…":"Import endorsements"}</Button><Button variant="outline" className="h-10 border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white" disabled={importingTacho} onClick={()=>tachoFileRef.current?.click()}><FileUp className="mr-2 h-4 w-4"/>{importingTacho?"Importing…":"Import tachograph cards"}</Button><Button className="h-10 bg-[#35C9C3] text-[#102F46] hover:bg-[#9DE8E5]" onClick={()=>{setDriverToAdd("");setShowDriverPicker(true);}}><Plus className="mr-2 h-4 w-4"/>Add record</Button></div></div></header>
    {endorsementImportReport&&<section className="mt-5 rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-5 shadow-sm" aria-live="polite"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold text-emerald-950">Endorsement import completed</h2><p className="mt-1 text-sm text-emerald-900">Completed {new Date(endorsementImportReport.completedAt).toLocaleString("en-GB")}. Review every driver and offence below. Imported entries are included in the compliance register points total.</p></div><Badge className="bg-emerald-700 text-white">{endorsementImportReport.imported} new endorsements</Badge></div><div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4"><div className="rounded-lg bg-white p-3"><div className="text-2xl font-semibold text-emerald-950">{endorsementImportReport.imported}</div><div className="text-xs text-slate-600">Imported</div></div><div className="rounded-lg bg-white p-3"><div className="text-2xl font-semibold">{endorsementImportReport.alreadyPresent}</div><div className="text-xs text-slate-600">Already recorded</div></div><div className="rounded-lg bg-white p-3"><div className="text-2xl font-semibold">{endorsementImportReport.excluded}</div><div className="text-xs text-slate-600">Former drivers excluded</div></div><div className="rounded-lg bg-white p-3"><div className="text-2xl font-semibold">{endorsementImportReport.invalidRows.length}</div><div className="text-xs text-slate-600">Invalid rows skipped</div></div></div><div className="mt-4 overflow-x-auto rounded-lg border border-emerald-200 bg-white"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-emerald-100 text-xs uppercase text-emerald-950"><tr><th className="p-3">Driver</th><th className="p-3">Source driver ID</th><th className="p-3">Offence</th><th className="p-3">Points</th><th className="p-3">Offence date</th><th className="p-3">Points expiry</th><th className="p-3">Import result</th></tr></thead><tbody>{endorsementImportReport.details.map((item,index)=><tr key={index} className="border-t border-emerald-100"><td className="p-3 font-medium">{item.driverName}</td><td className="p-3">{item.driverId}</td><td className="p-3">{item.code}</td><td className="p-3 font-semibold">{item.points}</td><td className="p-3">{dateLabel(item.offenceDate)}</td><td className="p-3">{dateLabel(item.expiryDate)}</td><td className="p-3"><Badge variant={item.status==="Imported"?"default":"outline"}>{item.status}</Badge></td></tr>)}</tbody></table>{!endorsementImportReport.details.length&&<p className="p-4 text-sm text-slate-600">No valid endorsement rows were imported or already present.</p>}</div>{(endorsementImportReport.invalidRows.length>0||endorsementImportReport.unmatched.length>0)&&<div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><strong>Needs attention</strong>{endorsementImportReport.invalidRows.map((item,index)=><p key={"invalid"+index}>{item}</p>)}{endorsementImportReport.unmatched.map((item,index)=><p key={"unmatched"+index}>Unmatched: {item}</p>)}</div>}</section>}
    <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[{label:"Active drivers",value:drivers.length,icon:Users,filter:"all" as const,accent:"border-t-4 border-t-[#2B8E91]",iconTone:"bg-sky-100 text-[#167E8A]",valueTone:"text-[#102F46]"},{label:"Records due within 90 days",value:expiring,icon:Clock3,filter:"due" as const,accent:"border-t-4 border-t-amber-400",iconTone:"bg-amber-100 text-amber-700",valueTone:"text-amber-950"},{label:"Expired compliance dates",value:expired,icon:AlertTriangle,filter:"expired" as const,accent:"border-t-4 border-t-rose-500",iconTone:"bg-rose-100 text-rose-700",valueTone:"text-rose-950"},{label:"Missing licence records",value:missing,icon:ShieldCheck,filter:"missing" as const,accent:"border-t-4 border-t-violet-500",iconTone:"bg-violet-100 text-violet-700",valueTone:"text-violet-950"}].map(item=><button type="button" key={item.label} onClick={()=>selectFilter(item.filter)} aria-pressed={activeFilter===item.filter} className={`w-full rounded-2xl border text-left ${item.accent} bg-white p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#35C9C3] ${activeFilter===item.filter?"ring-2 ring-slate-400":""}`}><div className="flex items-center justify-between gap-3"><p className="text-xs font-semibold uppercase tracking-wide text-[#71889A]">{item.label}</p><span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${item.iconTone}`}><item.icon className="h-5 w-5"/></span></div><p className={`mt-3 text-3xl font-semibold ${item.valueTone}`}>{item.value}</p><p className="mt-2 text-xs text-[#71889A]">Tap to view records →</p></button>)}</div>
    {preview&&<section className="mt-6 rounded-2xl border border-[#DCE7EF] bg-white p-5 shadow-sm"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold text-[#17384F]">Import review</h2><p className="mt-1 text-sm text-[#71889A]">The importer first matches the source DRIVERID to the driver directory ID, then falls back to first given name and surname while ignoring middle names. Agreed aliases are applied, and former employees are excluded. Existing non-empty fields are retained.</p></div><Badge variant="outline">{readyToImport} ready to import</Badge></div><div className="mt-4 grid gap-3 sm:grid-cols-3"><div className="text-sm"><strong>Unmatched: {preview.unmatched.length}</strong></div><div className="text-sm"><strong>Ambiguous: {preview.ambiguous.length}</strong></div><p className="text-sm">Invalid dates: <strong>{preview.invalid}</strong></p></div>{needsManualMatch.length>0&&<div className="mt-5 rounded-xl border border-[#DCE7EF] p-4"><h3 className="font-semibold text-[#17384F]">Resolve driver matches</h3><p className="mt-1 text-sm text-[#71889A]">Choose the correct existing driver for each unmatched or ambiguous spreadsheet row. The selected app driver ID will be retained.</p><div className="mt-3 space-y-3">{needsManualMatch.map((row:any)=><div key={row.driverName} className="grid gap-2 sm:grid-cols-2 sm:items-center"><span className="text-sm font-medium">{row.driverName}</span><select className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm" value={manualMatches[row.driverName]||""} onChange={e=>setManualMatches(current=>({...current,[row.driverName]:e.target.value}))}><option value="">Select matching driver…</option>{drivers.map((driver:any)=><option key={driver._docId} value={driver._docId}>{driver.name}</option>)}</select></div>)}</div></div>}<div className="mt-4 flex gap-2"><Button disabled={importing||!readyToImport} onClick={()=>void saveImport()}>{importing?"Importing…":"Confirm import"}</Button><Button variant="outline" onClick={()=>{setPreview(null);setManualMatches({});}}>Cancel</Button></div></section>}
    {showDriverPicker&&<section className="mt-6 rounded-2xl border border-[#D7E7EF] bg-white p-5 shadow-sm"><div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold text-[#17384F]">Choose driver for compliance record</h2><p className="mt-1 text-sm text-[#71879A]">Select the correct driver. No driver is preselected, so a new record cannot accidentally open against Adam Rossiter.</p></div><Button variant="ghost" size="icon" onClick={()=>setShowDriverPicker(false)}><X className="h-4 w-4"/></Button></div><div className="mt-4 flex flex-col gap-3 sm:flex-row"><select aria-label="Choose driver" className="h-10 min-w-0 flex-1 rounded-md border border-input bg-white px-3 text-sm" value={driverToAdd} onChange={e=>setDriverToAdd(e.target.value)}><option value="">Select a driver…</option>{drivers.map((driver:any)=><option key={driver._docId} value={driver._docId}>{driver.name}</option>)}</select><Button disabled={!driverToAdd} onClick={()=>{const driver=drivers.find((item:any)=>item._docId===driverToAdd);if(driver){setShowDriverPicker(false);openEditor(driver);}}}>Continue</Button><Button variant="outline" onClick={()=>{setShowDriverPicker(false);window.location.href="/driver-sign-on";}}>Add a new driver</Button></div><p className="mt-2 text-xs text-[#71879A]">To create someone who is not yet listed, use Driver sign-on, then return here to add their compliance record.</p></section>}
    {selected&&form&&<section className="mt-6 rounded-2xl border border-[#D7E7EF] bg-[#F3F7FA] p-5 shadow-sm"><div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold text-[#17384F]">{selected.name}</h2><p className="mt-1 text-sm text-[#71889A]">Update the driver's compliance record. Dates are stored as ISO dates and displayed in UK format.</p></div><Button variant="ghost" size="icon" onClick={closeEditor}><X className="h-4 w-4"/></Button></div><div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{[{key:"licenceNumber",label:"Driving licence number",type:"text"},{key:"licenceValidFrom",label:"Licence valid from",type:"date"},{key:"licenceValidTo",label:"Driving licence expiry",type:"date"},{key:"consentExpiry",label:"DVLA consent expiry",type:"date"},{key:"cpcExpiry",label:"Driver CPC expiry",type:"date"},{key:"tachoCardExpiry",label:"Tachograph card expiry",type:"date"},{key:"dbsDate",label:"DBS check date",type:"date"},{key:"trainingExpiry",label:"Training review / expiry",type:"date"}].map(field=><div key={field.key}><Label>{field.label}</Label><Input className="mt-1.5 bg-white" type={field.type} value={(form as any)[field.key]||""} onChange={e=>setForm({...form,[field.key]:e.target.value})}/></div>)}</div><div className="mt-5 rounded-xl border border-[#DCE7EF] bg-white p-4"><h3 className="font-semibold text-[#17384F]">Document applicability</h3><p className="mt-1 text-xs text-[#71879A]">Confirm role requirements before marking either document not applicable. This only suppresses the missing-date alert; it does not assess driving eligibility.</p><div className="mt-3 grid gap-4 sm:grid-cols-2"><div><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={form.cpcApplicability==="not-applicable"} onChange={e=>setForm({...form,cpcApplicability:e.target.checked?"not-applicable":"required"})}/><span><strong>Driver CPC not required for this role</strong></span></label>{form.cpcApplicability==="not-applicable"&&<div className="mt-2"><Label>Reason confirmed</Label><Input className="mt-1" value={form.cpcApplicabilityReason||""} onChange={e=>setForm({...form,cpcApplicabilityReason:e.target.value})} placeholder="e.g. role does not involve driving a vehicle requiring CPC"/></div>}</div><div><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={form.tachoApplicability==="not-applicable"} onChange={e=>setForm({...form,tachoApplicability:e.target.checked?"not-applicable":"required"})}/><span><strong>Tachograph card not required for this role</strong></span></label>{form.tachoApplicability==="not-applicable"&&<div className="mt-2"><Label>Reason confirmed</Label><Input className="mt-1" value={form.tachoApplicabilityReason||""} onChange={e=>setForm({...form,tachoApplicabilityReason:e.target.value})} placeholder="e.g. role does not require tachograph use"/></div>}</div></div></div><div className="mt-5 rounded-xl border border-[#DCE7EF] bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold text-[#17384F]">Section 88, DVLA licence renewal</h3><p className="mt-1 max-w-3xl text-xs text-[#71879A]">Record the date sent and the date DVLA received the completed application, plus supporting evidence. Proof of posting alone does not establish that DVLA received a complete application or that every Section 88 condition is met.</p></div>{isSection88Active(form as ComplianceRecord)&&<Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Covered under Section 88</Badge>}</div><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><div><Label>Application sent to DVLA</Label><Input className="mt-1" type="date" value={form.section88ApplicationSentDate||""} onChange={e=>setForm({...form,section88ApplicationSentDate:e.target.value})}/></div><div><Label>DVLA received application</Label><Input className="mt-1" type="date" value={form.section88DvlaReceivedDate||""} onChange={e=>setForm({...form,section88DvlaReceivedDate:e.target.value})}/></div><div><Label>Evidence type</Label><select className="mt-1 h-10 w-full rounded-md border border-input bg-white px-3 text-sm" value={form.section88EvidenceType||"recorded-delivery"} onChange={e=>setForm({...form,section88EvidenceType:e.target.value})}><option value="recorded-delivery">Recorded / Special Delivery proof</option><option value="dvla-acknowledgement">DVLA acknowledgement</option><option value="online-confirmation">Online application confirmation</option><option value="other">Other evidence</option></select></div><div><Label>Tracking / evidence reference</Label><div className="mt-1 flex gap-2"><Input className="min-w-0 flex-1" value={form.section88TrackingReference||""} onChange={e=>setForm({...form,section88TrackingReference:e.target.value})} placeholder="Tracking number or reference"/><a href={form.section88TrackingReference?.trim()?`https://www.royalmail.com/track-your-item#/tracking-results/${encodeURIComponent(form.section88TrackingReference.trim().replace(/\s+/g,"").toUpperCase())}`:"https://www.royalmail.com/track-your-item"} target="_blank" rel="noopener noreferrer" title="Open Royal Mail tracking results with this reference" aria-label="Track item on Royal Mail with the entered reference" className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-md border border-[#D7E7EF] bg-white px-3 text-sm font-medium text-[#17384F] shadow-sm transition-colors hover:bg-[#EEF5F9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#35C9C3]"><ExternalLink className="h-4 w-4"/>Track item</a></div></div></div><div className="mt-4 flex flex-col gap-3"><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={!!form.section88EvidenceReceived} onChange={e=>setForm({...form,section88EvidenceReceived:e.target.checked,section88Confirmed:e.target.checked?form.section88Confirmed:false})}/><span><strong>Evidence received and checked</strong><span className="block text-xs text-[#71879A]">Keep the original proof or DVLA acknowledgement with the driver's compliance records.</span></span></label><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={!!form.section88Confirmed} disabled={!form.section88EvidenceReceived||!form.section88ApplicationSentDate||!form.section88DvlaReceivedDate} onChange={e=>setForm({...form,section88Confirmed:e.target.checked,section88Ended:false,section88EndReason:""})}/><span><strong>Section 88 criteria checked and confirmed</strong><span className="block text-xs text-[#71879A]">When confirmed, the licence-expiry warning is replaced by a Section 88 status for up to 12 months from the date DVLA received the completed application.</span></span></label><label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={!!form.section88Ended} onChange={e=>setForm({...form,section88Ended:e.target.checked,section88Confirmed:e.target.checked?false:form.section88Confirmed})}/><span><strong>Section 88 cover has ended</strong><span className="block text-xs text-[#71879A]">Select when the new licence is issued, the application is withdrawn/refused, or another ending condition applies.</span></span></label></div>{form.section88Ended&&<div className="mt-3"><Label>Reason Section 88 ended</Label><Input className="mt-1" value={form.section88EndReason||""} onChange={e=>setForm({...form,section88EndReason:e.target.value})} placeholder="e.g. New licence issued, application refused"/></div>}{form.section88Confirmed&&<p className="mt-3 text-xs text-emerald-800">Confirmed by {form.section88CheckedBy||profile.displayName||"current user"}{form.section88CheckedAt?(" on "+new Date(form.section88CheckedAt).toLocaleDateString("en-GB")):" when saved"}. Check the driver's eligibility remains valid.</p>}</div><div className="mt-5 rounded-xl border border-[#DCE7EF] bg-white p-4"><div className="flex items-center justify-between"><div><h3 className="font-semibold text-[#17384F]">Licence endorsements</h3><p className="mt-1 text-xs text-[#71879A]">Record confirmed endorsements only. Points total is calculated from the entries below.</p></div><Badge variant={totalPoints>=9?"destructive":"outline"}>{totalPoints} points recorded</Badge></div><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><div><Label>Offence code</Label><Input className="mt-1" value={endorsement.offenceCode} onChange={e=>setEndorsement({...endorsement,offenceCode:e.target.value})} placeholder="e.g. SP30"/></div><div><Label>Points</Label><Input className="mt-1" type="number" min="1" max="11" value={endorsement.points} onChange={e=>setEndorsement({...endorsement,points:Number(e.target.value)})}/></div><div><Label>Offence date</Label><Input className="mt-1" type="date" value={endorsement.offenceDate} onChange={e=>setEndorsement({...endorsement,offenceDate:e.target.value})}/></div><div><Label>Expiry date (if known)</Label><Input className="mt-1" type="date" value={endorsement.expiryDate||""} onChange={e=>setEndorsement({...endorsement,expiryDate:e.target.value})}/></div></div><Button className="mt-3" variant="outline" size="sm" onClick={addEndorsement}>Add endorsement</Button>{(form.endorsements||[]).length>0&&<div className="mt-3 divide-y">{form.endorsements!.map((item,index)=><div key={index} className="flex items-center justify-between py-2 text-sm"><span><strong>{item.offenceCode}</strong>, {item.points} points, offence {dateLabel(item.offenceDate)}, expiry {dateLabel(item.expiryDate)}</span><Button size="sm" variant="ghost" onClick={()=>setForm({...form,endorsements:form.endorsements!.filter((_,i)=>i!==index)})}>Remove</Button></div>)}</div>}</div><div className="mt-4"><Label>Compliance notes</Label><textarea className="mt-1.5 min-h-20 w-full rounded-md border border-input bg-white px-3 py-2 text-sm" value={form.notes||""} onChange={e=>setForm({...form,notes:e.target.value})} placeholder="Record factual notes, source and follow-up required."/></div><div className="mt-5 flex flex-wrap gap-2"><Button disabled={saving} onClick={()=>void saveRecord()}><Save className="mr-2 h-4 w-4"/>{saving?"Saving…":"Save compliance record"}</Button>{selected.active!==false&&["lead","manager"].includes(profile.memberRole)&&<Button type="button" variant="destructive" onClick={()=>void markDriverInactive()}><UserX className="mr-2 h-4 w-4"/>Mark as inactive</Button>}<Button variant="outline" onClick={closeEditor}>Cancel</Button></div></section>}
    <TachoCardExceptions />
    <section ref={registerRef} className="mt-6 scroll-mt-5 rounded-2xl border border-[#DCE7EF] bg-white p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold text-[#17384F]">Driver compliance register</h2><p className="mt-1 text-xs text-[#71879A]">Records link to the existing driver directory. Select a driver to maintain their compliance details.</p><div className="mt-2 flex items-center gap-2 text-xs"><Badge variant="outline">{activeFilter==="all"?"All active drivers":activeFilter==="due"?"Due within 90 days":activeFilter==="expired"?"Expired compliance dates":"Missing licence records"}</Badge><button type="button" className="font-medium text-sky-700 underline" onClick={()=>selectFilter("all")}>Clear filter</button></div></div><div className="relative w-full sm:w-72"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"/><Input className="pl-9" placeholder="Search drivers…" value={search} onChange={e=>setSearch(e.target.value)}/></div></div><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[1020px] text-left text-sm"><thead className="sticky top-0 z-20 shadow-sm"><tr className="border-b border-[#DCE7EF] bg-[#EEF5F9] text-xs uppercase tracking-wide text-[#526C80]"><th className="py-3 pr-4">Driver</th><th className="py-3 pr-4">Licence expiry</th><th className="py-3 pr-4">CPC</th><th className="py-3 pr-4">Tacho card</th><th className="py-3 pr-4">Warning / expiry reason</th><th className="py-3 pr-4">Latest offence / conviction</th><th className="py-3 pr-4">Points</th><th className="py-3 pr-4">Status</th><th className="py-3 pr-4"></th></tr></thead><tbody>{filteredRows.map(({driver,record,duplicate})=>{const section88Active=isSection88Active(record);const status=section88Active?{label:"Covered under Section 88",tone:"secondary"}:statusFor(record?.licenceValidTo);const alerts=complianceAlerts(record);const visibleAlerts=activeFilter==="due"?alerts.filter(alert=>!alert.expired):activeFilter==="expired"?alerts.filter(alert=>alert.expired):alerts;const points=(record?.endorsements||[]).reduce((sum,item)=>sum+Number(item.points||0),0);const sixMonthsAgo=Date.now()-180*24*60*60*1000;const recentEndorsement=(record?.endorsements||[]).some(item=>Number(item.createdAt||0)>=sixMonthsAgo||!!((item.convictionDate||item.offenceDate)&&new Date((item.convictionDate||item.offenceDate)+"T00:00:00").getTime()>=sixMonthsAgo));const latestConviction=(record?.endorsements||[]).map(item=>item.convictionDate||item.offenceDate).filter(Boolean).sort((a,b)=>b.localeCompare(a))[0]||"";return <tr key={driver._docId} role="button" tabIndex={0} aria-label={`Open compliance record for ${driver.name}`} onClick={()=>openEditor(driver,record)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();openEditor(driver,record);}}} className="border-b border-[#E8EFF4] cursor-pointer hover:bg-[#F3F7FA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500"><td className="py-3 pr-4 font-medium text-[#17384F]"><div className="flex flex-wrap items-center gap-2">{driver.name}{record?.endorsementChangeAlert?<span title={`New conviction recorded on ${dateLabel(record.endorsementChangeDate)}. Remains flagged until a later conviction date is imported.`} aria-label="New conviction requires review" className="inline-flex items-center gap-1 rounded-full border border-red-300 bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800"><AlertTriangle className="h-3 w-3"/>NEW CONVICTION, REVIEW</span>:recentEndorsement&&<span title="An endorsement was added or updated in the last 6 months" aria-label="Recent endorsement change in the last 6 months" className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800"><Clock3 className="h-3 w-3"/>Changed in last 6 months</span>}{duplicate&&<span className="ml-2 text-xs text-red-600">Duplicate record, review</span>}</div>{visibleAlerts.length>0&&<div className="mt-1 space-y-1 font-normal">{visibleAlerts.map(alert=><div key={alert.key} className="text-xs text-rose-700">{alert.label}: {alert.expired?"Expired":`${alert.days} days remaining`} ({dateLabel(alert.date)})</div>)}</div>}</td><td className="py-3 pr-4">{dateLabel(record?.licenceValidTo)}</td><td className="py-3 pr-4">{record?.cpcApplicability==="not-applicable"?"Not applicable":dateLabel(record?.cpcExpiry)}</td><td className="py-3 pr-4">{record?.tachoApplicability==="not-applicable"?"Not applicable":dateLabel(record?.tachoCardExpiry)}</td><td className="py-3 pr-4">{visibleAlerts.length? <div className="space-y-1">{visibleAlerts.map(alert=><div key={alert.key} className="whitespace-nowrap"><Badge variant={alert.expired||alert.days<=30?"destructive":"outline"}>{alert.expired?"Expired":`${alert.days} days`}</Badge><span className="ml-2 text-xs">{alert.label}, {dateLabel(alert.date)}</span></div>)}</div> :activeFilter==="missing"?"Licence record missing":section88Active?<Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Covered under Section 88</Badge>:"No warning"}</td><td className="py-3 pr-4 whitespace-nowrap">{latestConviction?dateLabel(latestConviction):<span className="text-xs text-slate-400">Not supplied</span>}</td><td className="py-3 pr-4"><Badge variant={points>=9?"destructive":"outline"}>{points} pts</Badge></td><td className="py-3 pr-4"><Badge variant={status.tone as any}>{status.label}</Badge></td><td className="py-3 pr-4"><Button size="sm" variant="outline" onClick={e=>{e.stopPropagation();openEditor(driver,record);}}><Pencil className="mr-1 h-3 w-3"/>Manage</Button></td></tr>})}</tbody></table></div>{!filteredRows.length&&<div className="py-10 text-center text-sm text-muted-foreground">No drivers match this filter or search.</div>}</section>
    <p className="mt-4 flex items-start gap-2 text-xs text-[#71879A]"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0"/>Importing updates the compliance register only. It does not alter the driver directory or original spreadsheet. CPC fields are imported when present in the same CSV. Former employees Joanne Marshall, Krzysztof Rojek and Steven Woodward are excluded. A daily driver compliance summary is scheduled for 08:00. Changes saved or imported here trigger an immediate compliance evaluation. The scheduled daily check provides a backstop.</p>
  </div>;
}