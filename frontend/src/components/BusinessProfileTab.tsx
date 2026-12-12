import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { api } from "../api";
import type { Business, User } from "../types";

interface BusinessProfileTabProps {
  user: User;
  business: Business;
  onBusinessUpdated: (business: Business) => void;
}

export function BusinessProfileTab({
  user,
  business,
  onBusinessUpdated
}: BusinessProfileTabProps) {
  const [name, setName] = useState(business.name);
  const [email, setEmail] = useState(business.email || "");
  const [phone, setPhone] = useState(business.phone || "");
  const [address, setAddress] = useState(business.address || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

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
        name,
        email: email.trim() ? email.trim() : null,
        phone: phone.trim() ? phone.trim() : null,
        address: address.trim() ? address.trim() : null
      });
      onBusinessUpdated(updated);
      setSuccess("Business profile updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update business profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings-grid">
      <section className="card">
        <h2>Account details</h2>
        <p className="muted">Your authenticated workspace identity</p>
        <dl className="account-list">
          <div>
            <dt>Name</dt>
            <dd>{user.name}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{user.email}</dd>
          </div>
          <div>
            <dt>Role</dt>
            <dd>
              <span className="status">{user.role}</span>
            </dd>
          </div>
          <div>
            <dt>Business ID</dt>
            <dd className="mono">{business.id}</dd>
          </div>
        </dl>
      </section>

      <section className="card">
        <h2>Business profile</h2>
        <p className="muted">Update your rental business information stored in PostgreSQL.</p>
        {error && <div className="error">{error}</div>}
        {success && <div className="success">{success}</div>}
        <form className="profile-form" onSubmit={handleSave}>
          <label>
            <span>Business name</span>
            <input
              required
              minLength={2}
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
              placeholder="+1 555-0100"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
          <label>
            <span>Business address</span>
            <input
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
