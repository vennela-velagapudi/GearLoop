import { useCallback, useEffect, useState } from "react";
import {
  Boxes,
  Building2,
  CalendarDays,
  LayoutDashboard,
  LogOut,
  PackageCheck,
  Plus,
  RotateCcw,
  Search,
  Users
} from "lucide-react";
import { ApiError, api } from "./api";
import { AuthPage } from "./components/AuthPage";
import { BusinessProfileTab } from "./components/BusinessProfileTab";
import type { AuthSession, Business, Equipment, Summary } from "./types";

type AuthMode = "login" | "register";

function getInitialAuthMode(): AuthMode {
  return window.location.pathname === "/register" ? "register" : "login";
}

function setBrowserPath(path: string) {
  if (window.location.pathname !== path) {
    window.history.pushState({}, "", path);
  }
}

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode>(getInitialAuthMode);

  const [tab, setTab] = useState("Overview");
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [summary, setSummary] = useState<Summary>({
    equipment: 0,
    reservations: 0,
    customers: 0,
    active: 0,
    pending: 0
  });
  const [error, setError] = useState("");
  const [submittingEquipment, setSubmittingEquipment] = useState(false);

  const [name, setName] = useState("");
  const [category, setCategory] = useState("Photography");
  const [price, setPrice] = useState("500");

  const clearWorkspaceState = useCallback(() => {
    setSession(null);
    setEquipment([]);
    setSummary({ equipment: 0, reservations: 0, customers: 0, active: 0, pending: 0 });
    setTab("Overview");
    setError("");
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [equipmentRows, summaryData] = await Promise.all([
        api.listEquipment(),
        api.getSummary()
      ]);
      setEquipment(equipmentRows);
      setSummary(summaryData);
      setError("");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearWorkspaceState();
        setAuthMode("login");
        setBrowserPath("/login");
        return;
      }
      setError(
        err instanceof Error ? err.message : "Unable to connect to GearLoop API."
      );
    }
  }, [clearWorkspaceState]);

  useEffect(() => {
    let active = true;
    async function restoreSession() {
      try {
        const current = await api.getMe();
        if (!active) return;
        setSession(current);
        if (
          window.location.pathname === "/login" ||
          window.location.pathname === "/register"
        ) {
          setBrowserPath("/");
        }
      } catch {
        if (!active) return;
        setSession(null);
        if (window.location.pathname !== "/register") {
          setAuthMode("login");
          setBrowserPath("/login");
        }
      } finally {
        if (active) setCheckingAuth(false);
      }
    }

    void restoreSession();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    function handlePopState() {
      if (window.location.pathname === "/register") {
        setAuthMode("register");
      } else if (window.location.pathname === "/login") {
        setAuthMode("login");
      }
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (session) {
      void loadWorkspaceData();
    }
  }, [session, loadWorkspaceData]);

  function handleSwitchAuthMode(mode: AuthMode) {
    setAuthMode(mode);
    setBrowserPath(mode === "register" ? "/register" : "/login");
  }

  function handleAuthenticated(nextSession: AuthSession) {
    setSession(nextSession);
    setTab("Overview");
    setError("");
    setBrowserPath("/");
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // Clear local state even if the API call fails.
    }
    clearWorkspaceState();
    setAuthMode("login");
    setBrowserPath("/login");
  }

  function handleBusinessUpdated(updated: Business) {
    setSession((prev) => (prev ? { ...prev, business: updated } : prev));
  }

  async function addEquipment(ev: React.FormEvent) {
    ev.preventDefault();
    setError("");
    setSubmittingEquipment(true);
    try {
      await api.createEquipment({
        name,
        category,
        dailyPrice: Number(price),
        deposit: 0
      });
      setName("");
      await loadWorkspaceData();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearWorkspaceState();
        setAuthMode("login");
        setBrowserPath("/login");
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : "Could not add equipment. Check the details and API."
      );
    } finally {
      setSubmittingEquipment(false);
    }
  }

  if (checkingAuth) {
    return (
      <div className="auth-shell">
        <div className="auth-card auth-loading">
          <span className="brand-icon">G</span>
          <p className="muted">Checking your GearLoop session...</p>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <AuthPage
        mode={authMode}
        onSwitchMode={handleSwitchAuthMode}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const nav = [
    { name: "Overview", icon: LayoutDashboard },
    { name: "Equipment", icon: Boxes },
    { name: "Reservations", icon: CalendarDays },
    { name: "Customers", icon: Users },
    { name: "Handover & Returns", icon: RotateCcw },
    { name: "Business", icon: Building2 }
  ];

  const userInitial = (session.user.name || session.user.email || "U")
    .trim()
    .charAt(0)
    .toUpperCase();

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-icon">G</span>
          <span>
            GearLoop
            <small>RENTAL OPERATIONS</small>
          </span>
        </div>

        <div className="nav-label">WORKSPACE</div>
        {nav.map((n) => (
          <button
            key={n.name}
            className={tab === n.name ? "nav active" : "nav"}
            onClick={() => setTab(n.name)}
          >
            <n.icon size={18} />
            {n.name}
          </button>
        ))}

        <div className="side-bottom">
          <div>Keep every rental moving.</div>
          <small>{session.business.name}</small>
          <button type="button" className="logout-btn" onClick={handleLogout}>
            <LogOut size={15} />
            Log out
          </button>
        </div>
      </aside>

      <main className="main">
        <header>
          <div>
            <div className="eyebrow">WORKSPACE / {tab.toUpperCase()}</div>
            <h1>{tab === "Overview" ? `Welcome, ${session.user.name}.` : tab}</h1>
            <p className="muted">
              {tab === "Overview"
                ? `Here’s what’s happening with ${session.business.name}.`
                : "Manage your rental operations in one place."}
            </p>
          </div>
          <button
            type="button"
            className="profile profile-btn"
            onClick={() => setTab("Business")}
            title="View business profile"
          >
            <div className="avatar">{userInitial}</div>
            <div>
              <b>{session.user.name}</b>
              <small>{session.business.name}</small>
            </div>
          </button>
        </header>

        {error && <div className="error">{error}</div>}

        {tab === "Overview" && (
          <>
            <div className="welcome">
              <div>
                <span className="welcome-tag">YOUR RENTAL WORKSPACE</span>
                <h2>
                  Everything rented.
                  <br />
                  Everything in control.
                </h2>
                <p>Track equipment, bookings and returns without the spreadsheet shuffle.</p>
              </div>
              <div className="welcome-art">
                <PackageCheck size={82} />
              </div>
            </div>

            <div className="section-head">
              <div>
                <h2>Business overview</h2>
                <p className="muted">A live snapshot of your workspace</p>
              </div>
              <button className="secondary" onClick={loadWorkspaceData}>
                Refresh data
              </button>
            </div>

            <div className="stats">
              {[
                { label: "Total equipment", value: summary.equipment, icon: Boxes },
                { label: "Reservations", value: summary.reservations, icon: CalendarDays },
                { label: "Customers", value: summary.customers, icon: Users },
                { label: "Currently rented", value: summary.active, icon: RotateCcw }
              ].map((x) => (
                <div className="stat" key={x.label}>
                  <div className="stat-top">
                    <span>{x.label}</span>
                    <x.icon size={18} />
                  </div>
                  <strong>{x.value}</strong>
                  <small>From your database</small>
                </div>
              ))}
            </div>

            <div className="section-head">
              <div>
                <h2>Equipment inventory</h2>
                <p className="muted">Your latest equipment records</p>
              </div>
              <button className="primary" onClick={() => setTab("Equipment")}>
                <Plus size={16} /> Add equipment
              </button>
            </div>
            <EquipmentTable rows={equipment} />
          </>
        )}

        {tab === "Equipment" && (
          <>
            <div className="section-head">
              <div>
                <h2>Equipment inventory</h2>
                <p className="muted">Add and view rentable equipment.</p>
              </div>
            </div>
            <form className="add-form" onSubmit={addEquipment}>
              <input
                required
                placeholder="Equipment name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <input
                placeholder="Category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
              <input
                required
                type="number"
                min="1"
                placeholder="Daily price"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
              <button className="primary" disabled={submittingEquipment}>
                <Plus size={16} />
                {submittingEquipment ? "Adding..." : "Add item"}
              </button>
            </form>
            <EquipmentTable rows={equipment} />
          </>
        )}

        {tab === "Business" && (
          <BusinessProfileTab
            user={session.user}
            business={session.business}
            onBusinessUpdated={handleBusinessUpdated}
          />
        )}

        {tab !== "Overview" && tab !== "Equipment" && tab !== "Business" && (
          <div className="empty">
            <Search size={32} />
            <h2>{tab} workspace</h2>
            <p>
              This module is part of the next implementation phase. Your authenticated API and
              business-scoped inventory are ready.
            </p>
          </div>
        )}

        <footer>
          GEARLOOP <span>RENT SMARTER. TRACK EVERYTHING.</span>
        </footer>
      </main>
    </div>
  );
}

function EquipmentTable({ rows }: { rows: Equipment[] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>EQUIPMENT</th>
            <th>CATEGORY</th>
            <th>SERIAL NUMBER</th>
            <th>DAILY RATE</th>
            <th>STATUS</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <b>{r.name}</b>
              </td>
              <td>{r.category}</td>
              <td>{r.serialNumber || "—"}</td>
              <td>₹{r.dailyPrice.toLocaleString("en-IN")}</td>
              <td>
                <span className="status">{r.status}</span>
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={5} className="no-data">
                No equipment found. Add your first item to get started.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
