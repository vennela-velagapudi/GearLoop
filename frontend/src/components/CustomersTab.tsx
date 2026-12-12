import { useMemo, useState } from "react";
import { CalendarPlus, Eye, Pencil, Plus, Search, X } from "lucide-react";
import { ApiError, api } from "../api";
import type { Customer, Reservation, ReservationDraft } from "../types";
import { formatCurrency, formatDate, statusBadgeClass } from "../utils/format";

interface CustomersTabProps {
  customers: Customer[];
  reservations: Reservation[];
  onChanged: () => Promise<void>;
  onUnauthorized: () => void;
  onBookForCustomer: (draft: ReservationDraft) => void;
}

export function CustomersTab({
  customers,
  reservations,
  onChanged,
  onUnauthorized,
  onBookForCustomer
}: CustomersTabProps) {
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");

  // Add/edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  // Details modal
  const [selected, setSelected] = useState<Customer | null>(null);

  const reservationStatsByCustomer = useMemo(() => {
    const map = new Map<string, { total: number; active: number }>();
    for (const r of reservations) {
      const current = map.get(r.customerId) || { total: 0, active: 0 };
      current.total += 1;
      if (r.status === "ACTIVE") current.active += 1;
      map.set(r.customerId, current);
    }
    return map;
  }, [reservations]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(needle) ||
        (c.email || "").toLowerCase().includes(needle) ||
        (c.phone || "").toLowerCase().includes(needle)
    );
  }, [customers, search]);

  function openAddModal() {
    setEditing(null);
    setName("");
    setEmail("");
    setPhone("");
    setFormError("");
    setFormOpen(true);
  }

  function openEditModal(customer: Customer) {
    setEditing(customer);
    setName(customer.name);
    setEmail(customer.email || "");
    setPhone(customer.phone || "");
    setFormError("");
    setFormOpen(true);
  }

  async function handleSave(ev: React.FormEvent) {
    ev.preventDefault();
    setFormError("");
    setNotice("");
    setSaving(true);
    try {
      if (editing) {
        await api.updateCustomer(editing.id, {
          name: name.trim(),
          email: email.trim() ? email.trim() : null,
          phone: phone.trim() ? phone.trim() : null
        });
        setNotice(`Updated customer "${name.trim()}".`);
      } else {
        await api.createCustomer({
          name: name.trim(),
          email: email.trim() || undefined,
          phone: phone.trim() || undefined
        });
        setNotice(`Added customer "${name.trim()}".`);
      }
      setFormOpen(false);
      await onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setFormError(err instanceof Error ? err.message : "Could not save customer.");
    } finally {
      setSaving(false);
    }
  }

  const selectedReservations = useMemo(() => {
    if (!selected) return [];
    return reservations.filter((r) => r.customerId === selected.id);
  }, [selected, reservations]);

  return (
    <>
      <div className="section-head">
        <div>
          <h2>Customers</h2>
          <p className="muted">
            Manage rental clients and inspect each customer’s booking history.
          </p>
        </div>
        <button type="button" className="primary" onClick={openAddModal}>
          <Plus size={16} /> Add customer
        </button>
      </div>

      {notice && <div className="success">{notice}</div>}

      <div className="toolbar">
        <div className="search-box">
          <Search size={15} />
          <input
            type="search"
            placeholder="Search by customer name, email, or phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {search && (
          <button
            type="button"
            className="link-btn"
            onClick={() => setSearch("")}
          >
            Clear search
          </button>
        )}
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>CUSTOMER</th>
              <th>EMAIL</th>
              <th>PHONE</th>
              <th>RESERVATIONS</th>
              <th>ADDED</th>
              <th>ACTIONS</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((customer) => {
              const stats = reservationStatsByCustomer.get(customer.id) || {
                total: 0,
                active: 0
              };
              return (
                <tr key={customer.id}>
                  <td>
                    <b>{customer.name}</b>
                  </td>
                  <td>{customer.email || "—"}</td>
                  <td>{customer.phone || "—"}</td>
                  <td>
                    {stats.total} total
                    {stats.active > 0 && (
                      <>
                        {" "}
                        <span className="badge badge-blue">{stats.active} active</span>
                      </>
                    )}
                  </td>
                  <td>{formatDate(customer.createdAt)}</td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="secondary btn-sm"
                        onClick={() => setSelected(customer)}
                      >
                        <Eye size={14} /> Details
                      </button>
                      <button
                        type="button"
                        className="secondary btn-sm"
                        onClick={() => openEditModal(customer)}
                      >
                        <Pencil size={14} /> Edit
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="no-data">
                  {customers.length === 0
                    ? "No customers yet. Click 'Add customer' to register your first rental client."
                    : "No customers match your search."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {formOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (!saving) setFormOpen(false);
          }}
        >
          <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{editing ? "Edit customer" : "Add customer"}</h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close modal"
                disabled={saving}
                onClick={() => setFormOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            {formError && <div className="error">{formError}</div>}
            <form className="modal-form" onSubmit={handleSave}>
              <label>
                <span>Full name *</span>
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  placeholder="Rohan Verma"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                <span>Email address</span>
                <input
                  type="email"
                  placeholder="rohan@studio.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label>
                <span>Phone number</span>
                <input
                  maxLength={40}
                  placeholder="+91 98765 43210"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </label>
              <div className="modal-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={saving}
                  onClick={() => setFormOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="primary" disabled={saving}>
                  {saving ? "Saving..." : editing ? "Save changes" : "Add customer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selected && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelected(null)}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{selected.name}</h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close customer details"
                onClick={() => setSelected(null)}
              >
                <X size={18} />
              </button>
            </div>
            <dl className="detail-grid">
              <div>
                <dt>Email</dt>
                <dd>{selected.email || "—"}</dd>
              </div>
              <div>
                <dt>Phone</dt>
                <dd>{selected.phone || "—"}</dd>
              </div>
              <div>
                <dt>Added on</dt>
                <dd>{formatDate(selected.createdAt)}</dd>
              </div>
              <div>
                <dt>Total bookings</dt>
                <dd>{selectedReservations.length}</dd>
              </div>
            </dl>

            <h3 className="subhead">
              Reservation history ({selectedReservations.length})
            </h3>
            {selectedReservations.length === 0 ? (
              <p className="empty-inline">
                This customer has no reservations yet.
              </p>
            ) : (
              <ul className="compact-list">
                {selectedReservations.map((r) => (
                  <li key={r.id}>
                    <div>
                      <b>{r.items.map((i) => i.equipment?.name).join(", ") || "—"}</b>
                      <small>
                        {formatDate(r.startDate)} – {formatDate(r.endDate)} ·{" "}
                        {formatCurrency(r.totalAmount)}
                      </small>
                    </div>
                    <span className={statusBadgeClass(r.status)}>{r.status}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="modal-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  const id = selected.id;
                  setSelected(null);
                  onBookForCustomer({ customerId: id });
                }}
              >
                <CalendarPlus size={14} /> New reservation
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  const target = selected;
                  setSelected(null);
                  openEditModal(target);
                }}
              >
                <Pencil size={14} /> Edit customer
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
