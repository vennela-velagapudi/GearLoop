import { useEffect, useState } from "react";
import { Check, Copy, Save, ShieldCheck } from "lucide-react";
import { ApiError, api } from "../api";
import type { Business, User } from "../types";
import { formatDate } from "../utils/format";

interface BusinessProfileTabProps {
  user: User;
  business: Business;
  onBusinessUpdated: (business: Business) => void;
  onUnauthorized: () => void;
}

export function BusinessProfileTab({
  user,
  business,
  onBusinessUpdated,
  onUnauthorized
}: BusinessProfileTabProps) {
  const [name, setName] = useState(business.name);
  const [email, setEmail] = useState(business.email || "");
  const [phone, setPhone] = useState(business.phone || "");
  const [address, setAddress] = useState(business.address || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [copiedState, setCopiedState] = useState<"idle" | "copied" | "failed">("idle");

  async function handleCopyBusinessId() {
    try {
      await navigator.clipboard.writeText(business.id);
      setCopiedState("copied");
      setTimeout(() => setCopiedState("idle"), 2000);
    } catch {
      setCopiedState("failed");
      setTimeout(() => setCopiedState("idle"), 3000);
    }
  }

  useEffect(() => {
    setName(business.name);
    setEmail(business.email || "");
    setPhone(business.phone || "");
    setAddress(business.address || "");
  }, [business]);

  async function handleSave(ev: React.FormEvent) {
    ev.preventDefault();
    setError("");
    setSuccess("");
    setSaving(true);
    try {
      const updated = await api.updateBusiness({
        name: name.trim(),
        email: email.trim() ? email.trim() : null,
        phone: phone.trim() ? phone.trim() : null,
        address: address.trim() ? address.trim() : null
      });
      onBusinessUpdated(updated);
      setSuccess("Business profile updated.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : "Could not update business profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings-grid">
      <section className="card">
        <h2>Account & access details</h2>
        <p className="muted">
          Your authenticated identity is managed by the backend and cannot be changed via
          profile forms.
        </p>
        <dl className="account-list">
          <div>
            <dt>Name</dt>
            <dd>{user.name}</dd>
          </div>
          <div>
            <dt>Login email</dt>
            <dd>{user.email}</dd>
          </div>
          <div>
            <dt>Account role (read-only)</dt>
            <dd>
              <span className="badge badge-green">{user.role}</span>
              <div className="role-note">
                <ShieldCheck size={14} />
                <span>
                  Business owners have full read and write access to their own isolated
                  workspace.
                </span>
              </div>
            </dd>
          </div>
          <div>
            <dt>Business ID (read-only)</dt>
            <dd className="copy-row">
              <span className="mono">{business.id}</span>
              <button
                type="button"
                className="secondary btn-sm"
                onClick={() => void handleCopyBusinessId()}
              >
                {copiedState === "copied" ? <Check size={13} /> : <Copy size={13} />}
                {copiedState === "copied"
                  ? "Copied"
                  : copiedState === "failed"
                    ? "Select & copy ID"
                    : "Copy ID"}
              </button>
            </dd>
          </div>
          <div>
            <dt>Workspace created</dt>
            <dd>{formatDate(business.createdAt)}</dd>
          </div>
        </dl>
      </section>

      <section className="card">
        <h2>Business profile</h2>
        <p className="muted">
          Update your rental business contact details stored in PostgreSQL.
        </p>
        {error && <div className="error">{error}</div>}
        {success && <div className="success">{success}</div>}
        <form className="profile-form" onSubmit={handleSave}>
          <label>
            <span>Business name *</span>
            <input
              required
              minLength={2}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            <span>Contact email</span>
            <input
              type="email"
              placeholder="contact@yourbusiness.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label>
            <span>Contact phone</span>
            <input
              maxLength={40}
              placeholder="+1 555-0100"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
          <label>
            <span>Business address</span>
            <input
              maxLength={250}
              placeholder="123 Studio Lane, Austin, TX"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </label>
          <div>
            <button type="submit" className="primary" disabled={saving}>
              <Save size={16} />
              {saving ? "Saving..." : "Save changes"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
