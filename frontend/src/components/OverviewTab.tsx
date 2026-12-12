import {
  Boxes,
  CalendarDays,
  CheckCircle2,
  Clock,
  IndianRupee,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  Users,
  Wrench
} from "lucide-react";
import type { Equipment, NavTab, Reservation, Summary } from "../types";
import { formatCurrency, formatDate, statusBadgeClass } from "../utils/format";

interface OverviewTabProps {
  businessName: string;
  equipment: Equipment[];
  reservations: Reservation[];
  summary: Summary;
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (tab: NavTab) => void;
  onStartNewReservation: () => void;
}

export function OverviewTab({
  businessName,
  equipment,
  reservations,
  summary,
  loading,
  onRefresh,
  onNavigate,
  onStartNewReservation
}: OverviewTabProps) {
  const availableCount =
    summary.availableEquipment ??
    equipment.filter((e) => e.status === "AVAILABLE").length;
  const rentedCount =
    summary.rentedEquipment ??
    equipment.filter((e) => e.status === "RENTED").length;
  const maintenanceCount =
    summary.maintenanceEquipment ??
    equipment.filter((e) => e.status === "MAINTENANCE").length;
  const completedReservations = reservations.filter((r) => r.status === "COMPLETED");
  const activeOrConfirmed = reservations.filter(
    (r) => r.status === "ACTIVE" || r.status === "CONFIRMED"
  );

  const completedCount = summary.completed ?? completedReservations.length;
  const activeOrConfirmedCount =
    summary.confirmed !== undefined
      ? summary.active + summary.confirmed
      : activeOrConfirmed.length;
  const completedRevenue =
    summary.completedRevenue ??
    completedReservations.reduce((sum, r) => sum + r.totalAmount, 0);
  const bookedPipelineRevenue =
    summary.bookedPipelineRevenue ??
    activeOrConfirmed.reduce((sum, r) => sum + r.totalAmount, 0);

  const upcomingHandovers = reservations
    .filter((r) => r.status === "PENDING" || r.status === "CONFIRMED")
    .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
    .slice(0, 4);

  const activeRentalsDue = reservations
    .filter((r) => r.status === "ACTIVE")
    .sort((a, b) => new Date(a.endDate).getTime() - new Date(b.endDate).getTime())
    .slice(0, 4);

  const recentReservations = reservations.slice(0, 5);
  const recentEquipment = equipment.slice(0, 5);

  const metrics = [
    {
      label: "Total equipment",
      value: summary.equipment,
      sub: `${availableCount} available now`,
      icon: Boxes
    },
    {
      label: "Currently rented",
      value: rentedCount,
      sub: `${summary.active} active reservations`,
      icon: RotateCcw
    },
    {
      label: "Under maintenance",
      value: maintenanceCount,
      sub: maintenanceCount > 0 ? "Needs inspection" : "All operational",
      icon: Wrench
    },
    {
      label: "Customers",
      value: summary.customers,
      sub: "Registered clients",
      icon: Users
    },
    {
      label: "Pending bookings",
      value: summary.pending,
      sub: "Awaiting confirmation",
      icon: Clock
    },
    {
      label: "Completed rentals",
      value: completedCount,
      sub: `${summary.reservations} total reservations`,
      icon: CheckCircle2
    }
  ];

  return (
    <>
      <div className="welcome">
        <div>
          <span className="welcome-tag">YOUR RENTAL WORKSPACE</span>
          <h2>
            Everything rented.
            <br />
            Everything in control.
          </h2>
          <p>
            Live inventory, customer bookings, handovers, and returns for {businessName}.
          </p>
          <div className="welcome-actions">
            <button type="button" className="primary" onClick={onStartNewReservation}>
              <Plus size={16} /> New reservation
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => onNavigate("Equipment")}
            >
              <Boxes size={16} /> Manage equipment
            </button>
          </div>
        </div>
        <div className="welcome-art">
          <PackageCheck size={82} />
        </div>
      </div>

      <div className="section-head">
        <div>
          <h2>Business overview</h2>
          <p className="muted">Calculated directly from your live database records</p>
        </div>
        <button
          type="button"
          className="secondary"
          disabled={loading}
          onClick={onRefresh}
        >
          <RefreshCw size={14} /> {loading ? "Refreshing..." : "Refresh data"}
        </button>
      </div>

      <div className="stats stats-6">
        {metrics.map((m) => (
          <div className="stat" key={m.label}>
            <div className="stat-top">
              <span>{m.label}</span>
              <m.icon size={18} />
            </div>
            <strong>{m.value}</strong>
            <small>{m.sub}</small>
          </div>
        ))}
      </div>

      <div className="revenue-strip">
        <div className="revenue-card">
          <div className="stat-top">
            <span>Completed rental revenue</span>
            <IndianRupee size={17} />
          </div>
          <strong>{formatCurrency(completedRevenue)}</strong>
          <small>Sum of {completedCount} completed reservation(s)</small>
        </div>
        <div className="revenue-card">
          <div className="stat-top">
            <span>Active & confirmed bookings</span>
            <CalendarDays size={17} />
          </div>
          <strong>{formatCurrency(bookedPipelineRevenue)}</strong>
          <small>Sum of {activeOrConfirmedCount} active/confirmed reservation(s)</small>
        </div>
      </div>

      <div className="overview-grid">
        <section className="card">
          <div className="card-head">
            <div>
              <h2>Upcoming handovers</h2>
              <p className="muted">Pending and confirmed reservations</p>
            </div>
            <button
              type="button"
              className="link-btn"
              onClick={() => onNavigate("Handovers & Returns")}
            >
              Open handovers →
            </button>
          </div>
          {upcomingHandovers.length === 0 ? (
            <p className="empty-inline">No upcoming handovers scheduled.</p>
          ) : (
            <ul className="compact-list">
              {upcomingHandovers.map((r) => (
                <li key={r.id}>
                  <div>
                    <b>{r.customer?.name || "Customer"}</b>
                    <small>
                      {r.items.map((i) => i.equipment?.name).join(", ") || "—"} ·{" "}
                      {formatDate(r.startDate)} – {formatDate(r.endDate)}
                    </small>
                  </div>
                  <span className={statusBadgeClass(r.status)}>{r.status}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <div>
              <h2>Active rentals due for return</h2>
              <p className="muted">Currently handed-over equipment</p>
            </div>
            <button
              type="button"
              className="link-btn"
              onClick={() => onNavigate("Handovers & Returns")}
            >
              Record return →
            </button>
          </div>
          {activeRentalsDue.length === 0 ? (
            <p className="empty-inline">No active rentals out right now.</p>
          ) : (
            <ul className="compact-list">
              {activeRentalsDue.map((r) => (
                <li key={r.id}>
                  <div>
                    <b>{r.customer?.name || "Customer"}</b>
                    <small>
                      {r.items.map((i) => i.equipment?.name).join(", ") || "—"} · Due{" "}
                      {formatDate(r.endDate)}
                    </small>
                  </div>
                  <span className={statusBadgeClass(r.status)}>{r.status}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="section-head">
        <div>
          <h2>Recent reservations</h2>
          <p className="muted">Latest rental bookings across your business</p>
        </div>
        <button
          type="button"
          className="secondary"
          onClick={() => onNavigate("Reservations")}
        >
          View all reservations
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>CUSTOMER</th>
              <th>EQUIPMENT</th>
              <th>DATES</th>
              <th>TOTAL</th>
              <th>STATUS</th>
            </tr>
          </thead>
          <tbody>
            {recentReservations.map((r) => (
              <tr key={r.id}>
                <td>
                  <b>{r.customer?.name || "—"}</b>
                </td>
                <td>{r.items.map((i) => i.equipment?.name).join(", ") || "—"}</td>
                <td>
                  {formatDate(r.startDate)} – {formatDate(r.endDate)}
                </td>
                <td>{formatCurrency(r.totalAmount)}</td>
                <td>
                  <span className={statusBadgeClass(r.status)}>{r.status}</span>
                </td>
              </tr>
            ))}
            {recentReservations.length === 0 && (
              <tr>
                <td colSpan={5} className="no-data">
                  No reservations yet. Create your first booking to track rentals here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="section-head">
        <div>
          <h2>Recently added equipment</h2>
          <p className="muted">Latest items in your inventory</p>
        </div>
        <button
          type="button"
          className="primary"
          onClick={() => onNavigate("Equipment")}
        >
          <Plus size={16} /> Manage inventory
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>EQUIPMENT</th>
              <th>CATEGORY</th>
              <th>DAILY RATE</th>
              <th>CONDITION</th>
              <th>STATUS</th>
            </tr>
          </thead>
          <tbody>
            {recentEquipment.map((item) => (
              <tr key={item.id}>
                <td>
                  <b>{item.name}</b>
                </td>
                <td>{item.category}</td>
                <td>{formatCurrency(item.dailyPrice)}</td>
                <td>
                  <span className={statusBadgeClass(item.condition)}>{item.condition}</span>
                </td>
                <td>
                  <span className={statusBadgeClass(item.status)}>{item.status}</span>
                </td>
              </tr>
            ))}
            {recentEquipment.length === 0 && (
              <tr>
                <td colSpan={5} className="no-data">
                  No equipment found. Add your first item in the Equipment tab.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
