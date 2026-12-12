import { useEffect, useState } from "react";
import { Boxes, CalendarDays, Users, LayoutDashboard, RotateCcw, Plus, Search, PackageCheck } from "lucide-react";

const API = (import.meta.env.VITE_API_URL || "http://localhost:8000").replace(/\/$/, "");
type Equipment = { id:string; name:string; category:string; serialNumber?:string|null; dailyPrice:number; status:string; condition:string };
type Summary = { equipment:number; reservations:number; customers:number; active:number; pending:number };
export default function App() {
  const [tab,setTab] = useState("Overview");
  const [equipment,setEquipment] = useState<Equipment[]>([]);
  const [summary,setSummary] = useState<Summary>({equipment:0,reservations:0,customers:0,active:0,pending:0});
  const [error,setError] = useState("");
  const [name,setName] = useState(""); const [category,setCategory] = useState("Photography"); const [price,setPrice] = useState("500");
  async function load() {
    try {
      const [e,s] = await Promise.all([fetch(`${API}/api/equipment`),fetch(`${API}/api/summary`)]);
      if (!e.ok || !s.ok) throw new Error("Could not load data. Check that the backend and database are running.");
      setEquipment(await e.json()); setSummary(await s.json()); setError("");
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to connect to GearLoop API."); }
  }
  useEffect(()=>{load();},[]);
  async function addEquipment(ev:React.FormEvent) {
    ev.preventDefault();
    const response = await fetch(`${API}/api/equipment`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name,category,dailyPrice:Number(price),deposit:0})});
    if (!response.ok) { setError("Could not add equipment. Check the details and API."); return; }
    setName(""); await load();
  }
  const nav = [{name:"Overview",icon:LayoutDashboard},{name:"Equipment",icon:Boxes},{name:"Reservations",icon:CalendarDays},{name:"Customers",icon:Users},{name:"Handover & Returns",icon:RotateCcw}];
  return <div className="app"><aside className="sidebar"><div className="brand"><span className="brand-icon">G</span><span>GearLoop<small>RENTAL OPERATIONS</small></span></div><div className="nav-label">WORKSPACE</div>{nav.map(n=><button key={n.name} className={tab===n.name?"nav active":"nav"} onClick={()=>setTab(n.name)}><n.icon size={18}/>{n.name}</button>)}<div className="side-bottom">Keep every rental moving.<small>GearLoop · Demo workspace</small></div></aside>
  <main className="main"><header><div><div className="eyebrow">WORKSPACE / {tab.toUpperCase()}</div><h1>{tab==="Overview"?"Good afternoon.":tab}</h1><p className="muted">{tab==="Overview"?"Here’s what’s happening with your rental business.":"Manage your rental operations in one place."}</p></div><div className="profile"><div className="avatar">O</div><div><b>Workspace Owner</b><small>Demo Rentals</small></div></div></header>
  {error&&<div className="error">{error}</div>}
  {tab==="Overview"&&<><div className="welcome"><div><span className="welcome-tag">YOUR RENTAL WORKSPACE</span><h2>Everything rented.<br/>Everything in control.</h2><p>Track equipment, bookings and returns without the spreadsheet shuffle.</p></div><div className="welcome-art"><PackageCheck size={82}/></div></div><div className="section-head"><div><h2>Business overview</h2><p className="muted">A live snapshot of your workspace</p></div><button className="secondary" onClick={load}>Refresh data</button></div><div className="stats">{[{label:"Total equipment",value:summary.equipment,icon:Boxes},{label:"Reservations",value:summary.reservations,icon:CalendarDays},{label:"Customers",value:summary.customers,icon:Users},{label:"Currently rented",value:summary.active,icon:RotateCcw}].map(x=><div className="stat" key={x.label}><div className="stat-top"><span>{x.label}</span><x.icon size={18}/></div><strong>{x.value}</strong><small>From your database</small></div>)}</div><div className="section-head"><div><h2>Equipment inventory</h2><p className="muted">Your latest equipment records</p></div><button className="primary" onClick={()=>setTab("Equipment")}><Plus size={16}/> Add equipment</button></div><EquipmentTable rows={equipment}/></>}
  {tab==="Equipment"&&<><div className="section-head"><div><h2>Equipment inventory</h2><p className="muted">Add and view rentable equipment.</p></div></div><form className="add-form" onSubmit={addEquipment}><input required placeholder="Equipment name" value={name} onChange={e=>setName(e.target.value)}/><input placeholder="Category" value={category} onChange={e=>setCategory(e.target.value)}/><input required type="number" min="1" placeholder="Daily price" value={price} onChange={e=>setPrice(e.target.value)}/><button className="primary"><Plus size={16}/> Add item</button></form><EquipmentTable rows={equipment}/></>}
  {tab!=="Overview"&&tab!=="Equipment"&&<div className="empty"><Search size={32}/><h2>{tab} workspace</h2><p>This module is part of the next implementation step. Your core inventory and API are ready to test.</p></div>}
  <footer>GEARLOOP <span>RENT SMARTER. TRACK EVERYTHING.</span></footer></main></div>;
}
function EquipmentTable({rows}:{rows:Equipment[]}) { return <div className="table-wrap"><table><thead><tr><th>EQUIPMENT</th><th>CATEGORY</th><th>SERIAL NUMBER</th><th>DAILY RATE</th><th>STATUS</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td><b>{r.name}</b></td><td>{r.category}</td><td>{r.serialNumber||"—"}</td><td>₹{r.dailyPrice.toLocaleString("en-IN")}</td><td><span className="status">{r.status}</span></td></tr>)}{rows.length===0&&<tr><td colSpan={5} className="no-data">No equipment found. Add your first item to get started.</td></tr>}</tbody></table></div>}
