import { useMemo, useState } from "react";
import { CalendarSearch, Eye, Pencil, Plus, Search, X } from "lucide-react";
import { ApiError, api } from "../api";
import type {
  Equipment,
  EquipmentCondition,
  EquipmentStatus,
  Reservation,
  ReservationDraft
} from "../types";
import {
  addDaysInputDate,
  formatCurrency,
  formatDate,
  statusBadgeClass,
  todayInputDate
} from "../utils/format";

const STATUSES: EquipmentStatus[] = ["AVAILABLE", "RENTED", "MAINTENANCE", "RETIRED"];
const CONDITIONS: EquipmentCondition[] = ["EXCELLENT", "GOOD", "FAIR", "DAMAGED"];

interface EquipmentTabProps {
  equipment: Equipment[];
  reservations: Reservation[];
  onChanged: () => Promise<void>;
  onUnauthorized: () => void;
  onBookEquipment: (draft: ReservationDraft) => void;
}

export function EquipmentTab({
  equipment,
  reservations,
  onChanged,
  onUnauthorized,
  onBookEquipment
}: EquipmentTabProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");

  // Availability checker state
  const [availStart, setAvailStart] = useState(todayInputDate);
  const [availEnd, setAvailEnd] = useState(() => addDaysInputDate(todayInputDate(), 2));
  const [availLoading, setAvailLoading] = useState(false);
  const [availError, setAvailError] = useState("");
  const [availResults, setAvailResults] = useState<Equipment[] | null>(null);

  // Form modal (add/edit)
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Equipment | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Photography");
  const [serialNumber, setSerialNumber] = useState("");
  const [dailyPrice, setDailyPrice] = useState("500");
  const [deposit, setDeposit] = useState("0");
  const [status, setStatus] = useState<EquipmentStatus>("AVAILABLE");
  const [condition, setCondition] = useState<EquipmentCondition>("GOOD");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  // Details modal
  const [selected, setSelected] = useState<Equipment | null>(null);

  // Page feedback
  const [notice, setNotice] = useState("");

  const categories = useMemo(() => {
    const set = new Set(equipment.map((e) => e.category).filter(Boolean));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [equipment]);

  const activeHeldEquipmentIds = useMemo(() => {
    const ids = new Set<string>();
    for (const r of reservations) {
      if (r.status === "ACTIVE") {
        for (const item of r.items) ids.add(item.equipmentId);
      }
    }
    return ids;
  }, [reservations]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return equipment.filter((item) => {
      if (statusFilter !== "ALL" && item.status !== statusFilter) return false;
      if (categoryFilter !== "ALL" && item.category !== categoryFilter) return false;
      if (needle) {
        const hit =
          item.name.toLowerCase().includes(needle) ||
          item.category.toLowerCase().includes(needle) ||
          (item.serialNumber || "").toLowerCase().includes(needle);
        if (!hit) return false;
      }
      return true;
    });
  }, [equipment, search, statusFilter, categoryFilter]);

  function openAddModal() {
    setEditing(null);
    setName("");
    setCategory("Photography");
    setSerialNumber("");
    setDailyPrice("500");
    setDeposit("0");
    setStatus("AVAILABLE");
    setCondition("GOOD");
    setFormError("");
    setFormOpen(true);
  }

  function openEditModal(item: Equipment) {
    setEditing(item);
    setName(item.name);
    setCategory(item.category);
    setSerialNumber(item.serialNumber || "");
    setDailyPrice(String(item.dailyPrice));
    setDeposit(String(item.deposit));
    setStatus(item.status);
    setCondition(item.condition);
    setFormError("");
    setFormOpen(true);
  }

  async function handleSave(ev: React.FormEvent) {
    ev.preventDefault();
    setFormError("");
    setNotice("");

    const priceNum = Number(dailyPrice);
    const depositNum = Number(deposit || "0");
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setFormError("Daily price must be greater than 0.");
      return;
    }
    if (!Number.isFinite(depositNum) || depositNum < 0) {
      setFormError("Deposit must be 0 or greater.");
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        await api.updateEquipment(editing.id, {
          name: name.trim(),
          category: category.trim() || "General",
          serialNumber: serialNumber.trim() ? serialNumber.trim() : null,
          dailyPrice: priceNum,
          deposit: depositNum,
          status,
          condition
        });
        setNotice(`Updated "${name.trim()}".`);
      } else {
        await api.createEquipment({
          name: name.trim(),
          category: category.trim() || "General",
          serialNumber: serialNumber.trim() || undefined,
          dailyPrice: priceNum,
          deposit: depositNum,
          status,
          condition
        });
        setNotice(`Added "${name.trim()}" to inventory.`);
      }
      setFormOpen(false);
      await onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setFormError(err instanceof Error ? err.message : "Could not save equipment.");
    } finally {
      setSaving(false);
    }
  }

  async function handleCheckAvailability(ev: React.FormEvent) {
    ev.preventDefault();
    setAvailError("");
    if (!availStart || !availEnd || availEnd < availStart) {
      setAvailError("End date must be on or after start date.");
      return;
    }
    setAvailLoading(true);
    try {
      const res = await api.checkAvailability(availStart, availEnd);
      setAvailResults(res.available);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setAvailError(err instanceof Error ? err.message : "Could not check availability.");
      setAvailResults(null);
    } finally {
      setAvailLoading(false);
    }
  }

  const editingIsActivelyRented = editing
    ? activeHeldEquipmentIds.has(editing.id)
    : false;

  const selectedReservations = useMemo(() => {
    if (!selected) return [];
    return reservations.filter((r) =>
      r.items.some((item) => item.equipmentId === selected.id)
    );
  }, [selected, reservations]);

  return (
    <>
      <div className="section-head">
        <div>
          <h2>Equipment inventory</h2>
          <p className="muted">
            Search, filter, inspect, edit, and check date availability for your gear.
          </p>
        </div>
        <button type="button" className="primary" onClick={openAddModal}>
          <Plus size={16} /> Add equipment
        </button>
      </div>

      {notice && <div className="success">{notice}</div>}

      <div className="card availability-card">
        <div className="card-head">
          <div>
            <h2>Check rental date availability</h2>
            <p className="muted">
              Query the backend for equipment free across an inclusive date range.
            </p>
          </div>
        </div>
        <form className="inline-controls" onSubmit={handleCheckAvailability}>
          <label className="field-inline">
            <span>Start date</span>
            <input
              type="date"
              required
              value={availStart}
              onChange={(e) => {
                const next = e.target.value;
                setAvailStart(next);
                if (next && availEnd && next > availEnd) {
                  setAvailEnd(next);
                }
              }}
            />
          </label>
          <label className="field-inline">
            <span>End date</span>
            <input
              type="date"
              required
              min={availStart}
              value={availEnd}
              onChange={(e) => setAvailEnd(e.target.value)}
            />
          </label>
          <button type="submit" className="secondary" disabled={availLoading}>
            <CalendarSearch size={15} />
            {availLoading ? "Checking..." : "Check availability"}
          </button>
          {availResults !== null && (
            <button
              type="button"
              className="link-btn"
              onClick={() => setAvailResults(null)}
            >
              Clear
            </button>
          )}
        </form>
        {availError && <div className="error">{availError}</div>}
        {availResults !== null && (
          <div className="avail-results">
            <p className="muted">
              <b>{availResults.length}</b> item(s) available from{" "}
              <b>{availStart}</b> to <b>{availEnd}</b>:
            </p>
            {availResults.length === 0 ? (
              <p className="empty-inline">No equipment is available for those dates.</p>
            ) : (
              <div className="avail-chips">
                {availResults.map((item) => (
                  <div className="avail-chip" key={item.id}>
                    <div>
                      <b>{item.name}</b>
                      <small>
                        {item.category} · {formatCurrency(item.dailyPrice)}/day
                      </small>
                    </div>
                    <button
                      type="button"
                      className="secondary btn-sm"
                      onClick={() =>
                        onBookEquipment({
                          equipmentId: item.id,
                          startDate: availStart,
                          endDate: availEnd
                        })
                      }
                    >
                      Book
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="toolbar">
        <div className="search-box">
          <Search size={15} />
          <input
            type="search"
            placeholder="Search by name, category, or serial number..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
        >
          <option value="ALL">All categories</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="ALL">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        {(search || statusFilter !== "ALL" || categoryFilter !== "ALL") && (
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setSearch("");
              setStatusFilter("ALL");
              setCategoryFilter("ALL");
            }}
          >
            Clear filters
          </button>
        )}
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>EQUIPMENT</th>
              <th>CATEGORY</th>
              <th>SERIAL NUMBER</th>
              <th>DAILY RATE</th>
              <th>DEPOSIT</th>
              <th>CONDITION</th>
              <th>STATUS</th>
              <th>ACTIONS</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((item) => (
              <tr key={item.id}>
                <td>
                  <b>{item.name}</b>
                </td>
                <td>{item.category}</td>
                <td>{item.serialNumber || "—"}</td>
                <td>{formatCurrency(item.dailyPrice)}</td>
                <td>{formatCurrency(item.deposit)}</td>
                <td>
                  <span className={statusBadgeClass(item.condition)}>{item.condition}</span>
                </td>
                <td>
                  <span className={statusBadgeClass(item.status)}>{item.status}</span>
                </td>
                <td>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="secondary btn-sm"
                      onClick={() => setSelected(item)}
                    >
                      <Eye size={14} /> Details
                    </button>
                    <button
                      type="button"
                      className="secondary btn-sm"
                      onClick={() => openEditModal(item)}
                    >
                      <Pencil size={14} /> Edit
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8} className="no-data">
                  {equipment.length === 0
                    ? "No equipment yet. Click 'Add equipment' to add your first item."
                    : "No equipment matches your current search or filters."}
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
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{editing ? "Edit equipment" : "Add equipment"}</h2>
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
            {editingIsActivelyRented && (
              <div className="info-banner">
                This item is currently held by an active reservation. You can edit its
                name, category, serial number, pricing, or condition, but status cannot be
                changed to AVAILABLE or RETIRED until returned.
              </div>
            )}
            <form className="modal-form" onSubmit={handleSave}>
              <label>
                <span>Equipment name *</span>
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  placeholder="Sony A7 IV Camera"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <div className="form-row">
                <label>
                  <span>Category *</span>
                  <input
                    required
                    maxLength={80}
                    placeholder="Photography"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  />
                </label>
                <label>
                  <span>Serial number</span>
                  <input
                    maxLength={80}
                    placeholder="CAM-102"
                    value={serialNumber}
                    onChange={(e) => setSerialNumber(e.target.value)}
                  />
                </label>
              </div>
              <div className="form-row">
                <label>
                  <span>Daily rental price (₹) *</span>
                  <input
                    required
                    type="number"
                    min="1"
                    step="any"
                    value={dailyPrice}
                    onChange={(e) => setDailyPrice(e.target.value)}
                  />
                </label>
                <label>
                  <span>Security deposit (₹)</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={deposit}
                    onChange={(e) => setDeposit(e.target.value)}
                  />
                </label>
              </div>
              <div className="form-row">
                <label>
                  <span>Status</span>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as EquipmentStatus)}
                  >
                    {STATUSES.map((s) => (
                      <option
                        key={s}
                        value={s}
                        disabled={
                          editingIsActivelyRented &&
                          (s === "AVAILABLE" || s === "RETIRED")
                        }
                      >
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Condition</span>
                  <select
                    value={condition}
                    onChange={(e) => setCondition(e.target.value as EquipmentCondition)}
                  >
                    {CONDITIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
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
                  {saving ? "Saving..." : editing ? "Save changes" : "Add equipment"}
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
                aria-label="Close details"
                onClick={() => setSelected(null)}
              >
                <X size={18} />
              </button>
            </div>
            <dl className="detail-grid">
              <div>
                <dt>Category</dt>
                <dd>{selected.category}</dd>
              </div>
              <div>
                <dt>Serial number</dt>
                <dd>{selected.serialNumber || "—"}</dd>
              </div>
              <div>
                <dt>Daily rate</dt>
                <dd>{formatCurrency(selected.dailyPrice)}</dd>
              </div>
              <div>
                <dt>Security deposit</dt>
                <dd>{formatCurrency(selected.deposit)}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <span className={statusBadgeClass(selected.status)}>{selected.status}</span>
                </dd>
              </div>
              <div>
                <dt>Condition</dt>
                <dd>
                  <span className={statusBadgeClass(selected.condition)}>
                    {selected.condition}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Added on</dt>
                <dd>{formatDate(selected.createdAt)}</dd>
              </div>
            </dl>

            <h3 className="subhead">Reservation history ({selectedReservations.length})</h3>
            {selectedReservations.length === 0 ? (
              <p className="empty-inline">No reservations recorded for this item yet.</p>
            ) : (
              <ul className="compact-list">
                {selectedReservations.map((r) => (
                  <li key={r.id}>
                    <div>
                      <b>{r.customer?.name || "Customer"}</b>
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
              {selected.status !== "MAINTENANCE" && selected.status !== "RETIRED" && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    const id = selected.id;
                    setSelected(null);
                    onBookEquipment({ equipmentId: id });
                  }}
                >
                  Create reservation
                </button>
              )}
              <button
                type="button"
                className="primary"
                onClick={() => {
                  const target = selected;
                  setSelected(null);
                  openEditModal(target);
                }}
              >
                <Pencil size={14} /> Edit equipment
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
