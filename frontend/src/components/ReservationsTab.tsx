import { useEffect, useMemo, useState } from "react";
import { Check, Eye, Plus, Search, X, XCircle } from "lucide-react";
import { ApiError, api } from "../api";
import type {
  Customer,
  Equipment,
  NavTab,
  Reservation,
  ReservationDraft,
  ReservationStatus
} from "../types";
import {
  addDaysInputDate,
  calculateInclusiveDays,
  formatCurrency,
  formatDate,
  formatDateTime,
  statusBadgeClass,
  todayInputDate
} from "../utils/format";
import { ConfirmDialog } from "./ConfirmDialog";

const RESERVATION_STATUSES: ReservationStatus[] = [
  "PENDING",
  "CONFIRMED",
  "ACTIVE",
  "COMPLETED",
  "CANCELLED"
];

interface ReservationsTabProps {
  reservations: Reservation[];
  customers: Customer[];
  draft: ReservationDraft | null;
  onDraftConsumed: () => void;
  onChanged: () => Promise<void>;
  onUnauthorized: () => void;
  onNavigate: (tab: NavTab) => void;
}

export function ReservationsTab({
  reservations,
  customers,
  draft,
  onDraftConsumed,
  onChanged,
  onUnauthorized,
  onNavigate
}: ReservationsTabProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [notice, setNotice] = useState("");
  const [pageError, setPageError] = useState("");

  // Create reservation modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [startDate, setStartDate] = useState(todayInputDate);
  const [endDate, setEndDate] = useState(() => addDaysInputDate(todayInputDate(), 2));
  const [selectedEquipmentIds, setSelectedEquipmentIds] = useState<string[]>([]);
  const [availableItems, setAvailableItems] = useState<Equipment[]>([]);
  const [loadingAvail, setLoadingAvail] = useState(false);
  const [availError, setAvailError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  // Details & action state
  const [selected, setSelected] = useState<Reservation | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Reservation | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Handle incoming draft from Overview / Equipment / Customers
  useEffect(() => {
    if (!draft) return;
    setCustomerId(draft.customerId || customers[0]?.id || "");
    setStartDate(draft.startDate || todayInputDate());
    setEndDate(draft.endDate || addDaysInputDate(draft.startDate || todayInputDate(), 2));
    setSelectedEquipmentIds(draft.equipmentId ? [draft.equipmentId] : []);
    setFormError("");
    setCreateOpen(true);
    onDraftConsumed();
  }, [draft, customers, onDraftConsumed]);

  // Load real available equipment whenever create modal is open and date range is valid
  useEffect(() => {
    if (!createOpen) return;
    const days = calculateInclusiveDays(startDate, endDate);
    if (!days) {
      setAvailableItems([]);
      setAvailError("End date must be on or after start date.");
      return;
    }

    let active = true;
    setLoadingAvail(true);
    setAvailError("");

    api
      .checkAvailability(startDate, endDate)
      .then((res) => {
        if (!active) return;
        setAvailableItems(res.available);
        const availSet = new Set(res.available.map((e) => e.id));
        setSelectedEquipmentIds((prev) => prev.filter((id) => availSet.has(id)));
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setAvailError(
          err instanceof Error ? err.message : "Could not load equipment availability."
        );
        setAvailableItems([]);
      })
      .finally(() => {
        if (active) setLoadingAvail(false);
      });

    return () => {
      active = false;
    };
  }, [createOpen, startDate, endDate, onUnauthorized]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return reservations.filter((r) => {
      if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
      if (needle) {
        const custHit = (r.customer?.name || "").toLowerCase().includes(needle);
        const eqHit = r.items.some(
          (i) =>
            (i.equipment?.name || "").toLowerCase().includes(needle) ||
            (i.equipment?.serialNumber || "").toLowerCase().includes(needle)
        );
        if (!custHit && !eqHit) return false;
      }
      return true;
    });
  }, [reservations, search, statusFilter]);

  const inclusiveDays = calculateInclusiveDays(startDate, endDate);
  const selectedItems = availableItems.filter((item) =>
    selectedEquipmentIds.includes(item.id)
  );
  const dailySubtotal = selectedItems.reduce((sum, item) => sum + item.dailyPrice, 0);
  const depositTotal = selectedItems.reduce((sum, item) => sum + item.deposit, 0);
  const estimatedTotal = inclusiveDays ? inclusiveDays * dailySubtotal : 0;

  function openCreateModal() {
    setCustomerId(customers[0]?.id || "");
    const today = todayInputDate();
    setStartDate(today);
    setEndDate(addDaysInputDate(today, 2));
    setSelectedEquipmentIds([]);
    setFormError("");
    setCreateOpen(true);
  }

  function toggleEquipment(id: string) {
    setSelectedEquipmentIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function handleCreateReservation(ev: React.FormEvent) {
    ev.preventDefault();
    setFormError("");
    setNotice("");
    setPageError("");

    if (!customerId) {
      setFormError("Select a customer first.");
      return;
    }
    if (!inclusiveDays) {
      setFormError("Choose valid start and end dates.");
      return;
    }
    if (selectedEquipmentIds.length === 0) {
      setFormError("Select at least one available equipment item.");
      return;
    }

    setSubmitting(true);
    try {
      await api.createReservation({
        customerId,
        equipmentIds: selectedEquipmentIds,
        startDate,
        endDate
      });
      setCreateOpen(false);
      setNotice("Reservation created successfully.");
      await onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setFormError(
        err instanceof Error ? err.message : "Could not create reservation."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmReservation(r: Reservation) {
    setNotice("");
    setPageError("");
    setActionBusyId(r.id);
    try {
      const updated = await api.updateReservationStatus(r.id, "CONFIRMED");
      if (selected?.id === r.id) setSelected(updated);
      setNotice(`Confirmed reservation for ${r.customer?.name || "customer"}.`);
      await onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setPageError(
        err instanceof Error ? err.message : "Could not confirm reservation."
      );
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleConfirmCancel() {
    if (!cancelTarget) return;
    setNotice("");
    setPageError("");
    setActionBusyId(cancelTarget.id);
    try {
      const updated = await api.updateReservationStatus(cancelTarget.id, "CANCELLED");
      if (selected?.id === cancelTarget.id) setSelected(updated);
      setNotice(`Cancelled reservation for ${cancelTarget.customer?.name || "customer"}.`);
      setCancelTarget(null);
      await onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setPageError(
        err instanceof Error ? err.message : "Could not cancel reservation."
      );
      setCancelTarget(null);
    } finally {
      setActionBusyId(null);
    }
  }

  return (
    <>
      <div className="section-head">
        <div>
          <h2>Reservations</h2>
          <p className="muted">
            Create multi-item bookings with live availability checks, confirm pending
            orders, and manage cancellations.
          </p>
        </div>
        <button type="button" className="primary" onClick={openCreateModal}>
          <Plus size={16} /> New reservation
        </button>
      </div>

      {notice && <div className="success">{notice}</div>}
      {pageError && <div className="error">{pageError}</div>}

      <div className="toolbar">
        <div className="search-box">
          <Search size={15} />
          <input
            type="search"
            placeholder="Search by customer or equipment name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter reservations by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="ALL">All statuses</option>
          {RESERVATION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        {(search || statusFilter !== "ALL") && (
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setSearch("");
              setStatusFilter("ALL");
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
              <th>CUSTOMER</th>
              <th>EQUIPMENT</th>
              <th>RENTAL DATES</th>
              <th>TOTAL</th>
              <th>STATUS</th>
              <th>ACTIONS</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const busy = actionBusyId === r.id;
              return (
                <tr key={r.id}>
                  <td>
                    <b>{r.customer?.name || "—"}</b>
                  </td>
                  <td>
                    {r.items.map((i) => i.equipment?.name).join(", ") || "—"}
                  </td>
                  <td>
                    {formatDate(r.startDate)} – {formatDate(r.endDate)}
                  </td>
                  <td>{formatCurrency(r.totalAmount)}</td>
                  <td>
                    <span className={statusBadgeClass(r.status)}>{r.status}</span>
                  </td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="secondary btn-sm"
                        onClick={() => setSelected(r)}
                      >
                        <Eye size={14} /> Details
                      </button>
                      {r.status === "PENDING" && (
                        <button
                          type="button"
                          className="primary btn-sm"
                          disabled={busy}
                          onClick={() => handleConfirmReservation(r)}
                        >
                          <Check size={14} /> Confirm
                        </button>
                      )}
                      {(r.status === "PENDING" || r.status === "CONFIRMED") && (
                        <button
                          type="button"
                          className="danger-outline btn-sm"
                          disabled={busy}
                          onClick={() => setCancelTarget(r)}
                        >
                          <XCircle size={14} /> Cancel
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="no-data">
                  {reservations.length === 0
                    ? "No reservations yet. Click 'New reservation' to book equipment."
                    : "No reservations match your current search or status filter."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {createOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (!submitting) setCreateOpen(false);
          }}
        >
          <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>Create reservation</h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close reservation form"
                disabled={submitting}
                onClick={() => setCreateOpen(false)}
              >
                <X size={18} />
              </button>
            </div>

            {formError && <div className="error">{formError}</div>}

            {customers.length === 0 ? (
              <div className="info-banner">
                You need at least one customer before creating a reservation.{" "}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setCreateOpen(false);
                    onNavigate("Customers");
                  }}
                >
                  Add a customer first →
                </button>
              </div>
            ) : (
              <form className="modal-form" onSubmit={handleCreateReservation}>
                <label>
                  <span>Customer *</span>
                  <select
                    required
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                  >
                    <option value="">Select a customer</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.email ? ` (${c.email})` : ""}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="form-row">
                  <label>
                    <span>Start date *</span>
                    <input
                      type="date"
                      required
                      value={startDate}
                      onChange={(e) => {
                        const next = e.target.value;
                        setStartDate(next);
                        if (next && endDate && next > endDate) {
                          setEndDate(next);
                        }
                      }}
                    />
                  </label>
                  <label>
                    <span>End date *</span>
                    <input
                      type="date"
                      required
                      min={startDate}
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                    />
                  </label>
                </div>

                <div>
                  <span className="field-label">
                    Available equipment for selected dates *
                  </span>
                  {availError && <div className="error">{availError}</div>}
                  {loadingAvail ? (
                    <p className="muted">Checking live availability...</p>
                  ) : availableItems.length === 0 ? (
                    <p className="empty-inline">
                      No equipment is available for {startDate} to {endDate}.
                    </p>
                  ) : (
                    <div className="checklist">
                      {availableItems.map((item) => {
                        const checked = selectedEquipmentIds.includes(item.id);
                        return (
                          <label
                            key={item.id}
                            className={checked ? "check-item checked" : "check-item"}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleEquipment(item.id)}
                            />
                            <div className="check-item-body">
                              <b>{item.name}</b>
                              <small>
                                {item.category}
                                {item.serialNumber ? ` · ${item.serialNumber}` : ""} ·{" "}
                                {formatCurrency(item.dailyPrice)}/day
                                {item.deposit > 0
                                  ? ` · Deposit ${formatCurrency(item.deposit)}`
                                  : ""}
                              </small>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="pricing-summary">
                  <div>
                    <span>Rental duration</span>
                    <b>
                      {inclusiveDays ? `${inclusiveDays} day(s) inclusive` : "Invalid dates"}
                    </b>
                  </div>
                  <div>
                    <span>Selected items</span>
                    <b>{selectedItems.length}</b>
                  </div>
                  <div>
                    <span>Security deposits</span>
                    <b>{formatCurrency(depositTotal)}</b>
                  </div>
                  <div className="pricing-total">
                    <span>Estimated rental total</span>
                    <strong>{formatCurrency(estimatedTotal)}</strong>
                  </div>
                </div>

                <div className="modal-actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={submitting}
                    onClick={() => setCreateOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="primary"
                    disabled={
                      submitting ||
                      loadingAvail ||
                      !inclusiveDays ||
                      selectedEquipmentIds.length === 0
                    }
                  >
                    {submitting ? "Creating..." : "Create reservation"}
                  </button>
                </div>
              </form>
            )}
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
              <h2>Reservation details</h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close reservation details"
                onClick={() => setSelected(null)}
              >
                <X size={18} />
              </button>
            </div>

            <LifecycleStepper status={selected.status} />

            <dl className="detail-grid">
              <div>
                <dt>Customer</dt>
                <dd>{selected.customer?.name || "—"}</dd>
              </div>
              <div>
                <dt>Contact</dt>
                <dd>
                  {selected.customer?.email || selected.customer?.phone || "—"}
                </dd>
              </div>
              <div>
                <dt>Rental dates</dt>
                <dd>
                  {formatDate(selected.startDate)} – {formatDate(selected.endDate)}
                </dd>
              </div>
              <div>
                <dt>Total amount</dt>
                <dd>
                  <b>{formatCurrency(selected.totalAmount)}</b>
                </dd>
              </div>
            </dl>

            <h3 className="subhead">Equipment ({selected.items.length})</h3>
            <ul className="compact-list">
              {selected.items.map((item) => (
                <li key={item.id}>
                  <div>
                    <b>{item.equipment?.name || "Equipment"}</b>
                    <small>
                      {item.equipment?.category} ·{" "}
                      {formatCurrency(item.equipment?.dailyPrice || 0)}/day
                    </small>
                  </div>
                  <span className={statusBadgeClass(item.equipment?.status || "")}>
                    {item.equipment?.status}
                  </span>
                </li>
              ))}
            </ul>

            {selected.handover && (
              <div className="record-box">
                <b>Handover recorded</b> · {formatDateTime(selected.handover.handedOverAt)}
                <div>
                  Condition:{" "}
                  <span className={statusBadgeClass(selected.handover.condition)}>
                    {selected.handover.condition}
                  </span>
                </div>
                {selected.handover.notes && <p>{selected.handover.notes}</p>}
              </div>
            )}

            {selected.returned && (
              <div className="record-box">
                <b>Return recorded</b> · {formatDateTime(selected.returned.returnedAt)}
                <div>
                  Condition:{" "}
                  <span className={statusBadgeClass(selected.returned.condition)}>
                    {selected.returned.condition}
                  </span>
                </div>
                {selected.returned.notes && <p>{selected.returned.notes}</p>}
              </div>
            )}

            <div className="modal-actions">
              {selected.status === "PENDING" && (
                <button
                  type="button"
                  className="secondary"
                  disabled={actionBusyId === selected.id}
                  onClick={() => void handleConfirmReservation(selected)}
                >
                  <Check size={14} /> Confirm reservation
                </button>
              )}
              {(selected.status === "PENDING" ||
                selected.status === "CONFIRMED" ||
                selected.status === "ACTIVE") && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setSelected(null);
                    onNavigate("Handovers & Returns");
                  }}
                >
                  Open Handovers & Returns
                </button>
              )}
              <button
                type="button"
                className="primary"
                onClick={() => setSelected(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Cancel reservation?"
        description={`Are you sure you want to cancel the reservation for ${cancelTarget?.customer?.name || "this customer"}? Cancelled reservations cannot be re-opened or handed over.`}
        confirmLabel="Yes, cancel reservation"
        destructive
        busy={Boolean(cancelTarget && actionBusyId === cancelTarget.id)}
        onConfirm={handleConfirmCancel}
        onCancel={() => setCancelTarget(null)}
      />
    </>
  );
}

function LifecycleStepper({ status }: { status: ReservationStatus }) {
  if (status === "CANCELLED") {
    return (
      <div className="lifecycle-bar">
        <span className="badge badge-red">CANCELLED</span>
        <small>This reservation was cancelled and no longer reserves equipment.</small>
      </div>
    );
  }
  const steps: ReservationStatus[] = ["PENDING", "CONFIRMED", "ACTIVE", "COMPLETED"];
  const currentIdx = steps.indexOf(status);
  return (
    <div className="lifecycle-steps" aria-label="Reservation lifecycle">
      {steps.map((step, idx) => (
        <span
          key={step}
          className={
            idx < currentIdx
              ? "step done"
              : idx === currentIdx
                ? "step current"
                : "step"
          }
        >
          {step}
        </span>
      ))}
    </div>
  );
}
