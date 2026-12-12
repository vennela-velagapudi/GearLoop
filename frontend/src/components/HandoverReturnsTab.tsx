import { useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, PackageCheck, RotateCcw, X } from "lucide-react";
import { ApiError, api } from "../api";
import type { EquipmentCondition, Reservation } from "../types";
import {
  formatDate,
  formatDateTime,
  statusBadgeClass
} from "../utils/format";

const CONDITIONS: EquipmentCondition[] = ["EXCELLENT", "GOOD", "FAIR", "DAMAGED"];

interface HandoverReturnsTabProps {
  reservations: Reservation[];
  onChanged: () => Promise<void>;
  onUnauthorized: () => void;
}

export function HandoverReturnsTab({
  reservations,
  onChanged,
  onUnauthorized
}: HandoverReturnsTabProps) {
  const [notice, setNotice] = useState("");
  const [pageError, setPageError] = useState("");

  // Active modal: either "handover" or "return"
  const [modalMode, setModalMode] = useState<"handover" | "return" | null>(null);
  const [target, setTarget] = useState<Reservation | null>(null);
  const [condition, setCondition] = useState<EquipmentCondition>("GOOD");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState("");

  const readyForHandover = reservations.filter(
    (r) =>
      (r.status === "PENDING" || r.status === "CONFIRMED") && !r.handover
  );
  const activeRentals = reservations.filter(
    (r) => r.status === "ACTIVE" && Boolean(r.handover) && !r.returned
  );
  const completedReturns = reservations
    .filter((r) => r.status === "COMPLETED" && Boolean(r.returned))
    .slice(0, 10);

  function openHandoverModal(reservation: Reservation) {
    setModalMode("handover");
    setTarget(reservation);
    setCondition("GOOD");
    setNotes("");
    setModalError("");
  }

  function openReturnModal(reservation: Reservation) {
    setModalMode("return");
    setTarget(reservation);
    setCondition("GOOD");
    setNotes("");
    setModalError("");
  }

  function closeModal() {
    if (submitting) return;
    setModalMode(null);
    setTarget(null);
    setModalError("");
  }

  async function handleSubmit(ev: React.FormEvent) {
    ev.preventDefault();
    if (!target || !modalMode) return;

    setModalError("");
    setNotice("");
    setPageError("");
    setSubmitting(true);

    try {
      if (modalMode === "handover") {
        await api.recordHandover(target.id, {
          condition,
          notes: notes.trim() || undefined
        });
        setNotice(
          `Handover recorded for ${target.customer?.name || "customer"}. Reservation is now ACTIVE and equipment is RENTED.`
        );
      } else {
        await api.recordReturn(target.id, {
          condition,
          notes: notes.trim() || undefined
        });
        const resultingStatus =
          condition === "DAMAGED" ? "MAINTENANCE" : "AVAILABLE";
        setNotice(
          `Return recorded for ${target.customer?.name || "customer"}. Reservation is COMPLETED and equipment is now ${resultingStatus}.`
        );
      }
      setModalMode(null);
      setTarget(null);
      await onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setModalError(
        err instanceof Error ? err.message : "Could not record operation."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="section-head">
        <div>
          <h2>Handovers & Returns</h2>
          <p className="muted">
            Record physical equipment handovers and returns with condition tracking.
          </p>
        </div>
      </div>

      <div className="lifecycle-guide">
        <span className="badge badge-amber">PENDING</span>
        <ArrowRight size={14} />
        <span className="badge badge-blue">CONFIRMED</span>
        <ArrowRight size={14} />
        <span className="badge badge-blue">ACTIVE (RENTED)</span>
        <ArrowRight size={14} />
        <span className="badge badge-green">COMPLETED</span>
        <small>
          Returning gear as <b>DAMAGED</b> automatically moves equipment to{" "}
          <b>MAINTENANCE</b>.
        </small>
      </div>

      {notice && <div className="success">{notice}</div>}
      {pageError && <div className="error">{pageError}</div>}

      <div className="section-head">
        <div>
          <h2>Ready for handover ({readyForHandover.length})</h2>
          <p className="muted">
            Pending and confirmed reservations awaiting equipment pickup
          </p>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>CUSTOMER</th>
              <th>EQUIPMENT & CURRENT STATUS</th>
              <th>DATES</th>
              <th>RESERVATION STATUS</th>
              <th>ACTION</th>
            </tr>
          </thead>
          <tbody>
            {readyForHandover.map((r) => {
              const allItemsAvailable =
                r.items.length > 0 &&
                r.items.every((item) => item.equipment?.status === "AVAILABLE");
              return (
                <tr key={r.id}>
                  <td>
                    <b>{r.customer?.name || "—"}</b>
                  </td>
                  <td>
                    <div className="item-badges">
                      {r.items.map((i) => (
                        <span key={i.id} className="item-pill">
                          {i.equipment?.name}{" "}
                          <span className={statusBadgeClass(i.equipment?.status || "")}>
                            {i.equipment?.status}
                          </span>
                        </span>
                      ))}
                    </div>
                  </td>
                  <td>
                    {formatDate(r.startDate)} – {formatDate(r.endDate)}
                  </td>
                  <td>
                    <span className={statusBadgeClass(r.status)}>{r.status}</span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="primary btn-sm"
                      disabled={!allItemsAvailable}
                      title={
                        allItemsAvailable
                          ? "Record equipment handover"
                          : "All equipment items must be AVAILABLE before handover"
                      }
                      onClick={() => openHandoverModal(r)}
                    >
                      <PackageCheck size={14} /> Record handover
                    </button>
                    {!allItemsAvailable && (
                      <div className="inline-hint">
                        Requires all items AVAILABLE
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            {readyForHandover.length === 0 && (
              <tr>
                <td colSpan={5} className="no-data">
                  No reservations are currently waiting for handover.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="section-head">
        <div>
          <h2>Active rentals — ready for return ({activeRentals.length})</h2>
          <p className="muted">Equipment currently out with customers</p>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>CUSTOMER</th>
              <th>EQUIPMENT</th>
              <th>HANDED OVER</th>
              <th>DUE RETURN</th>
              <th>ACTION</th>
            </tr>
          </thead>
          <tbody>
            {activeRentals.map((r) => (
              <tr key={r.id}>
                <td>
                  <b>{r.customer?.name || "—"}</b>
                </td>
                <td>{r.items.map((i) => i.equipment?.name).join(", ") || "—"}</td>
                <td>
                  {r.handover ? (
                    <>
                      {formatDateTime(r.handover.handedOverAt)}{" "}
                      <span className={statusBadgeClass(r.handover.condition)}>
                        {r.handover.condition}
                      </span>
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td>{formatDate(r.endDate)}</td>
                <td>
                  <button
                    type="button"
                    className="primary btn-sm"
                    onClick={() => openReturnModal(r)}
                  >
                    <RotateCcw size={14} /> Record return
                  </button>
                </td>
              </tr>
            ))}
            {activeRentals.length === 0 && (
              <tr>
                <td colSpan={5} className="no-data">
                  No active rentals are awaiting return.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="section-head">
        <div>
          <h2>Recently completed returns ({completedReturns.length})</h2>
          <p className="muted">Completed rentals with return condition and resulting equipment status</p>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>CUSTOMER</th>
              <th>EQUIPMENT & RESULTING STATUS</th>
              <th>RETURNED AT</th>
              <th>RETURN CONDITION</th>
              <th>NOTES</th>
            </tr>
          </thead>
          <tbody>
            {completedReturns.map((r) => (
              <tr key={r.id}>
                <td>
                  <b>{r.customer?.name || "—"}</b>
                </td>
                <td>
                  <div className="item-badges">
                    {r.items.map((i) => (
                      <span key={i.id} className="item-pill">
                        {i.equipment?.name}{" "}
                        <span className={statusBadgeClass(i.equipment?.status || "")}>
                          {i.equipment?.status}
                        </span>
                      </span>
                    ))}
                  </div>
                </td>
                <td>{r.returned ? formatDateTime(r.returned.returnedAt) : "—"}</td>
                <td>
                  {r.returned ? (
                    <span className={statusBadgeClass(r.returned.condition)}>
                      {r.returned.condition}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td>{r.returned?.notes || "—"}</td>
              </tr>
            ))}
            {completedReturns.length === 0 && (
              <tr>
                <td colSpan={5} className="no-data">
                  No returns recorded yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {modalMode && target && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={closeModal}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>
                {modalMode === "handover"
                  ? "Record equipment handover"
                  : "Record equipment return"}
              </h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close modal"
                disabled={submitting}
                onClick={closeModal}
              >
                <X size={18} />
              </button>
            </div>

            {modalError && <div className="error">{modalError}</div>}

            <div className="record-box">
              <b>{target.customer?.name || "Customer"}</b> ·{" "}
              {formatDate(target.startDate)} – {formatDate(target.endDate)}
              <div>
                Equipment:{" "}
                <b>{target.items.map((i) => i.equipment?.name).join(", ")}</b>
              </div>
            </div>

            <form className="modal-form" onSubmit={handleSubmit}>
              <label>
                <span>
                  {modalMode === "handover"
                    ? "Equipment condition at handover *"
                    : "Equipment condition at return *"}
                </span>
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

              {modalMode === "return" && condition === "DAMAGED" && (
                <div className="warning-banner">
                  <AlertTriangle size={16} />
                  <span>
                    Marking this return as <b>DAMAGED</b> will automatically set the
                    equipment status to <b>MAINTENANCE</b> so it cannot be rebooked until
                    repaired.
                  </span>
                </div>
              )}

              <label>
                <span>
                  {modalMode === "handover"
                    ? "Handover notes (accessories, cables, inspection)"
                    : "Return / damage notes (optional)"}
                </span>
                <textarea
                  rows={3}
                  maxLength={1000}
                  placeholder={
                    modalMode === "handover"
                      ? "Includes charger, 2 batteries, carrying case..."
                      : "Describe return state or any damage observed..."
                  }
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </label>

              <div className="modal-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={submitting}
                  onClick={closeModal}
                >
                  Cancel
                </button>
                <button type="submit" className="primary" disabled={submitting}>
                  <CheckCircle2 size={15} />
                  {submitting
                    ? "Recording..."
                    : modalMode === "handover"
                      ? "Confirm handover"
                      : "Confirm return"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
