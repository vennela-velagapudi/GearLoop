import { useCallback, useEffect, useState } from "react";
import {
  Boxes,
  Building2,
  CalendarDays,
  LayoutDashboard,
  LogOut,
  Menu,
  RotateCcw,
  Users,
  X
} from "lucide-react";
import { ApiError, api } from "./api";
import { AuthPage } from "./components/AuthPage";
import { BusinessProfileTab } from "./components/BusinessProfileTab";
import { CustomersTab } from "./components/CustomersTab";
import { EquipmentTab } from "./components/EquipmentTab";
import { HandoverReturnsTab } from "./components/HandoverReturnsTab";
import { OverviewTab } from "./components/OverviewTab";
import { ReservationsTab } from "./components/ReservationsTab";
import type {
  AuthSession,
  Business,
  Customer,
  Equipment,
  NavTab,
  Reservation,
  ReservationDraft,
  Summary
} from "./types";

type AuthMode = "login" | "register";

const EMPTY_SUMMARY: Summary = {
  equipment: 0,
  reservations: 0,
  customers: 0,
  active: 0,
  pending: 0
};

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

  const [tab, setTab] = useState<NavTab>("Overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [summary, setSummary] = useState<Summary>(EMPTY_SUMMARY);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [error, setError] = useState("");

  const [reservationDraft, setReservationDraft] = useState<ReservationDraft | null>(
    null
  );

  const clearWorkspaceState = useCallback(() => {
    setSession(null);
    setEquipment([]);
    setCustomers([]);
    setReservations([]);
    setSummary(EMPTY_SUMMARY);
    setTab("Overview");
    setMobileMenuOpen(false);
    setError("");
    setReservationDraft(null);
  }, []);

  const handleUnauthorized = useCallback(() => {
    clearWorkspaceState();
    setAuthMode("login");
    setBrowserPath("/login");
  }, [clearWorkspaceState]);

  const loadWorkspaceData = useCallback(async () => {
    setLoadingWorkspace(true);
    try {
      const [equipmentRows, customerRows, reservationRows, summaryData] =
        await Promise.all([
          api.listEquipment(),
          api.listCustomers(),
          api.listReservations(),
          api.getSummary()
        ]);
      setEquipment(equipmentRows);
      setCustomers(customerRows);
      setReservations(reservationRows);
      setSummary(summaryData);
      setError("");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      setError(
        err instanceof Error ? err.message : "Unable to connect to GearLoop API."
      );
    } finally {
      setLoadingWorkspace(false);
    }
  }, [handleUnauthorized]);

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

  const sessionUserId = session?.user.id;
  useEffect(() => {
    if (sessionUserId) {
      void loadWorkspaceData();
    }
  }, [sessionUserId, loadWorkspaceData]);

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
    handleUnauthorized();
  }

  function handleBusinessUpdated(updated: Business) {
    setSession((prev) => (prev ? { ...prev, business: updated } : prev));
  }

  function handleNavigate(nextTab: NavTab) {
    setTab(nextTab);
    setMobileMenuOpen(false);
  }

  function handleOpenReservationDraft(draft: ReservationDraft) {
    setReservationDraft(draft);
    setTab("Reservations");
    setMobileMenuOpen(false);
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

  const nav: Array<{ name: NavTab; icon: typeof LayoutDashboard; badge?: number }> = [
    { name: "Overview", icon: LayoutDashboard },
    { name: "Equipment", icon: Boxes, badge: equipment.length || undefined },
    { name: "Customers", icon: Users, badge: customers.length || undefined },
    { name: "Reservations", icon: CalendarDays, badge: summary.pending || undefined },
    { name: "Handovers & Returns", icon: RotateCcw, badge: summary.active || undefined },
    { name: "Business Profile", icon: Building2 }
  ];

  const userInitial = (session.user.name || session.user.email || "U")
    .trim()
    .charAt(0)
    .toUpperCase();

  return (
    <div className="app">
      <div className="mobile-bar">
        <div className="mobile-brand">
          <span className="brand-icon">G</span>
          <div>
            <strong>GearLoop</strong>
            <small>{session.business.name}</small>
          </div>
        </div>
        <button
          type="button"
          className="icon-btn light-icon-btn"
          aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
          onClick={() => setMobileMenuOpen((open) => !open)}
        >
          {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      {mobileMenuOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      <aside className={mobileMenuOpen ? "sidebar open" : "sidebar"}>
        <div className="brand">
          <span className="brand-icon">G</span>
          <span>
            GearLoop
            <small>RENTAL OPERATIONS</small>
          </span>
        </div>

        <div className="nav-label">WORKSPACE</div>
        <nav aria-label="Main workspace navigation" className="nav-list">
          {nav.map((n) => (
            <button
              key={n.name}
              type="button"
              className={tab === n.name ? "nav active" : "nav"}
              aria-current={tab === n.name ? "page" : undefined}
              onClick={() => handleNavigate(n.name)}
            >
              <n.icon size={18} />
              <span className="nav-text">{n.name}</span>
              {n.badge !== undefined && <span className="nav-count">{n.badge}</span>}
            </button>
          ))}
        </nav>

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
                : `${session.business.name} · Rental operations workspace`}
            </p>
          </div>
          <button
            type="button"
            className="profile profile-btn"
            onClick={() => handleNavigate("Business Profile")}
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
          <OverviewTab
            businessName={session.business.name}
            equipment={equipment}
            reservations={reservations}
            summary={summary}
            loading={loadingWorkspace}
            onRefresh={loadWorkspaceData}
            onNavigate={handleNavigate}
            onStartNewReservation={() => handleOpenReservationDraft({})}
          />
        )}

        {tab === "Equipment" && (
          <EquipmentTab
            equipment={equipment}
            reservations={reservations}
            onChanged={loadWorkspaceData}
            onUnauthorized={handleUnauthorized}
            onBookEquipment={handleOpenReservationDraft}
          />
        )}

        {tab === "Customers" && (
          <CustomersTab
            customers={customers}
            reservations={reservations}
            onChanged={loadWorkspaceData}
            onUnauthorized={handleUnauthorized}
            onBookForCustomer={handleOpenReservationDraft}
          />
        )}

        {tab === "Reservations" && (
          <ReservationsTab
            reservations={reservations}
            customers={customers}
            draft={reservationDraft}
            onDraftConsumed={() => setReservationDraft(null)}
            onChanged={loadWorkspaceData}
            onUnauthorized={handleUnauthorized}
            onNavigate={handleNavigate}
          />
        )}

        {tab === "Handovers & Returns" && (
          <HandoverReturnsTab
            reservations={reservations}
            onChanged={loadWorkspaceData}
            onUnauthorized={handleUnauthorized}
          />
        )}

        {tab === "Business Profile" && (
          <BusinessProfileTab
            user={session.user}
            business={session.business}
            onBusinessUpdated={handleBusinessUpdated}
            onUnauthorized={handleUnauthorized}
          />
        )}

        <footer>
          GEARLOOP <span>RENT SMARTER. TRACK EVERYTHING.</span>
        </footer>
      </main>
    </div>
  );
}
